import {
  type Agent,
  formatSkillMarkdown,
  type RecordedBrowserPlaybook,
  type RunRecordedBrowserSkillResult,
  type SkillStudioDetail,
  type TestSkillStudioResult,
} from "@sapbot/contracts";
import {
  AlertTriangle,
  ArchiveRestore,
  Check,
  Columns2,
  Eye,
  FileCode2,
  History,
  Lock,
  Maximize2,
  Minimize2,
  Pencil,
  Pin,
  PinOff,
  Play,
  RotateCcw,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useI18n } from "../i18n.js";
import { isSubmitShortcut, K3StatusBadge } from "./K3Primitives.js";
import { MarkdownBody } from "./MarkdownBody.js";
import { MotionDialog } from "./MotionPrimitives.js";
import { K3SegmentControl, K3StatusDot } from "./ui/HorizonPrimitives";

export interface SkillStudioModalProps {
  open: boolean;
  skillPath: string | null;
  agents: Agent[];
  defaultAgentId?: string | null;
  onClose: () => void;
  onSaved?: (detail: SkillStudioDetail) => void;
  onDeleted?: (skillPath: string) => void;
}

type StudioTab = "editor" | "revisions" | "test";

const NEW_SKILL_TEMPLATE = `---
name: my-new-skill
description: Describe when an agent should use this skill.
---

# Instructions

1. State the exact workflow steps clearly.
2. Specify verification checks before finishing.
`;

export function SkillStudioModal({
  open,
  skillPath,
  agents,
  defaultAgentId,
  onClose,
  onSaved,
  onDeleted,
}: SkillStudioModalProps) {
  const { t } = useI18n();
  const [tab, setTab] = useState<StudioTab>("editor");
  const [detail, setDetail] = useState<SkillStudioDetail | null>(null);
  const [slugDraft, setSlugDraft] = useState("my-new-skill");
  const [newTitleDraft, setNewTitleDraft] = useState("My New Skill");
  const [newDescDraft, setNewDescDraft] = useState("Describe when an agent should use this skill.");
  const [newCategoryDraft, setNewCategoryDraft] = useState("Custom");
  const [newAllowedToolsDraft, setNewAllowedToolsDraft] = useState("");
  const [scopeAgentId, setScopeAgentId] = useState<string>("");
  const [contentDraft, setContentDraft] = useState(NEW_SKILL_TEMPLATE);
  const [noteDraft, setNoteDraft] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [editorView, setEditorView] = useState<"edit" | "split" | "preview">("edit");
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [expandedRevisionIds, setExpandedRevisionIds] = useState<Set<string>>(() => new Set());

  const [testAgentId, setTestAgentId] = useState(defaultAgentId ?? agents[0]?.id ?? "");
  const [testPrompt, setTestPrompt] = useState("");
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestSkillStudioResult | null>(null);
  const [replayVars, setReplayVars] = useState<Record<string, string>>({});
  const [replaying, setReplaying] = useState(false);
  const [replayResult, setReplayResult] = useState<RunRecordedBrowserSkillResult | null>(null);
  const [applyingReplayPatch, setApplyingReplayPatch] = useState(false);

  const parsedPlaybook = useMemo<RecordedBrowserPlaybook | null>(() => {
    const match = contentDraft.match(/```json\s+sapbot-browser-playbook\r?\n([\s\S]*?)\r?\n```/);
    if (!match?.[1]) return null;
    try {
      const parsed = JSON.parse(match[1]) as RecordedBrowserPlaybook;
      if (parsed && Array.isArray(parsed.steps)) return parsed;
      return null;
    } catch {
      return null;
    }
  }, [contentDraft]);

  useEffect(() => {
    if (!parsedPlaybook) {
      setReplayVars({});
      return;
    }
    setReplayVars((prev) => {
      const next: Record<string, string> = {};
      for (const p of parsedPlaybook.parameters ?? []) {
        next[p.key] = prev[p.key] ?? (p.sensitive ? "" : (p.defaultValue ?? ""));
      }
      return next;
    });
  }, [parsedPlaybook]);

  const loadDetail = useCallback(async (targetPath: string) => {
    setLoading(true);
    setError(null);
    try {
      const next = await window.sapbot.getSkillStudioDetail(targetPath);
      setDetail(next);
      setContentDraft(next.content);
      setSlugDraft(next.slug);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setTab("editor");
    setError(null);
    setStatusMessage(null);
    setTestResult(null);
    setReplayResult(null);
    setNoteDraft("");
    setConfirmDiscardOpen(false);
    setConfirmDeleteOpen(false);
    setExpandedRevisionIds(new Set());
    if (skillPath) {
      void loadDetail(skillPath);
    } else {
      setDetail(null);
      setSlugDraft("my-new-skill");
      setNewTitleDraft("My New Skill");
      setNewDescDraft("Describe when an agent should use this skill.");
      setNewCategoryDraft("Custom");
      setNewAllowedToolsDraft("");
      setScopeAgentId("");
      setContentDraft(NEW_SKILL_TEMPLATE);
    }
  }, [open, skillPath, loadDetail]);

  useEffect(() => {
    if (!open) return;
    if (!testAgentId && agents.length > 0) {
      setTestAgentId(defaultAgentId ?? agents[0]?.id ?? "");
    }
  }, [open, agents, defaultAgentId, testAgentId]);

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    setStatusMessage(null);
    try {
      const saved = await window.sapbot.saveSkillStudio({
        skillPath: detail?.path ?? skillPath ?? undefined,
        slug: !detail && !skillPath ? slugDraft.trim() : undefined,
        agentId: !detail && !skillPath && scopeAgentId ? scopeAgentId : undefined,
        content: contentDraft,
        note: noteDraft.trim() || undefined,
      });
      setDetail(saved);
      setContentDraft(saved.content);
      setNoteDraft("");
      setStatusMessage(t("Saved revision snapshot.", "Revisi skill disimpan."));
      onSaved?.(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleTogglePin = async () => {
    if (!detail) return;
    setSaving(true);
    setError(null);
    try {
      const updated = await window.sapbot.setSkillPinned(detail.path, !detail.pinned);
      setDetail(updated);
      setStatusMessage(
        updated.pinned ? t("Skill pinned.", "Skill disematkan.") : t("Skill unpinned.", "Sematan dilepas."),
      );
      onSaved?.(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const applyQuickCreateMetadata = (next: {
    title?: string;
    description?: string;
    category?: string;
    allowedTools?: string;
  }) => {
    const title = next.title ?? newTitleDraft;
    const description = next.description ?? newDescDraft;
    const category = next.category ?? newCategoryDraft;
    const allowedToolsRaw = next.allowedTools ?? newAllowedToolsDraft;
    const bodyMatch = contentDraft.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?([\s\S]*)$/);
    const existingBody =
      (bodyMatch?.[1] ?? contentDraft).trim() ||
      "# Instructions\n\n1. State the exact workflow steps clearly.";
    const tools = allowedToolsRaw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    setContentDraft(
      formatSkillMarkdown({
        name: title.trim() || slugDraft.trim() || "my-new-skill",
        description: description.trim() || "Describe when an agent should use this skill.",
        category: category.trim() || undefined,
        allowedTools: tools.length > 0 ? tools : undefined,
        instructions: existingBody,
      }),
    );
  };

  const handleDeleteSkill = async () => {
    if (!detail || detail.readOnly || deleting) return;
    setDeleting(true);
    setError(null);
    try {
      await window.sapbot.deleteSkill(detail.path);
      setConfirmDeleteOpen(false);
      onDeleted?.(detail.path);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setDeleting(false);
    }
  };

  const handleRestoreArchived = async () => {
    if (!detail) return;
    setSaving(true);
    setError(null);
    try {
      const restored = await window.sapbot.restoreArchivedSkill(detail.path);
      setDetail(restored);
      setStatusMessage(t("Archived skill restored.", "Skill arsip dipulihkan."));
      onSaved?.(restored);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleRollback = async (entryId: string) => {
    if (!detail) return;
    setSaving(true);
    setError(null);
    setStatusMessage(null);
    try {
      const rolled = await window.sapbot.rollbackSkillRevision({
        skillPath: detail.path,
        entryId,
      });
      setDetail(rolled);
      setContentDraft(rolled.content);
      setStatusMessage(t("Rolled back to selected revision.", "Dikembalikan ke revisi yang dipilih."));
      onSaved?.(rolled);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleRunTest = async () => {
    const activePath = detail?.path ?? skillPath;
    if (!activePath || !testAgentId || !testPrompt.trim()) return;
    setTesting(true);
    setError(null);
    setTestResult(null);
    try {
      if (detail && contentDraft !== detail.content) {
        const saved = await window.sapbot.saveSkillStudio({
          skillPath: detail.path,
          content: contentDraft,
          note: t("Auto-saved before Skill Studio test", "Disimpan otomatis sebelum uji coba"),
        });
        setDetail(saved);
        onSaved?.(saved);
      }
      const res = await window.sapbot.testSkillStudio({
        skillPath: activePath,
        agentId: testAgentId,
        testPrompt: testPrompt.trim(),
      });
      setTestResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setTesting(false);
    }
  };

  const activeFindings = detail?.securityFindings ?? [];
  const baselineContent = detail ? detail.content : NEW_SKILL_TEMPLATE;
  const isDirty = contentDraft !== baselineContent;
  const lineCount = contentDraft ? contentDraft.split("\n").length : 0;

  const requestClose = () => {
    if (isDirty && !saving) {
      setConfirmDiscardOpen(true);
      return;
    }
    setConfirmDiscardOpen(false);
    onClose();
  };

  return (
    <MotionDialog
      open={open}
      onClose={requestClose}
      ariaLabel={t("Skill Studio", "Studio Skill")}
      panelClassName={`k3-pane flex w-full flex-col overflow-hidden shadow-2xl transition-all ${
        fullscreen ? "h-[92vh] max-h-[92vh] max-w-6xl" : "max-h-[88vh] max-w-3xl"
      }`}
    >
      <div className="flex items-center justify-between gap-2 border-b border-[var(--k3-border-subtle)] px-5 py-3.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <Sparkles className="h-4 w-4 shrink-0 text-[#FF9829]" />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="truncate text-sm font-semibold text-[var(--k3-text-primary)]">
                {detail
                  ? `${t("Skill Studio", "Studio Skill")} · ${detail.name}`
                  : t("Create New Skill", "Buat Skill Baru")}
              </h3>
              {isDirty ? (
                <span className="shrink-0 rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                  {t("Unsaved", "Belum disimpan")}
                </span>
              ) : null}
            </div>
            <p className="truncate font-mono text-[10.5px] text-[var(--k3-text-secondary)]">
              {detail
                ? `${detail.scope.toUpperCase()} · ${detail.path}`
                : t(
                    "Define reusable SKILL.md instructions",
                    "Buat instruksi SKILL.md yang dapat dipakai ulang",
                  )}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => setFullscreen((v) => !v)}
            aria-label={
              fullscreen
                ? t("Exit fullscreen editor", "Keluar dari layar penuh")
                : t("Expand fullscreen editor", "Perbesar ke layar penuh")
            }
            title={
              fullscreen ? t("Compact modal", "Ukuran standar") : t("Fullscreen workspace", "Layar penuh")
            }
            className="rounded-[8px] p-1.5 text-[var(--k3-text-secondary)] hover:bg-[var(--k3-bg-hover)] hover:text-[var(--k3-text-primary)]"
          >
            {fullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={requestClose}
            aria-label={t("Close", "Tutup")}
            className="rounded-[8px] p-1.5 text-[var(--k3-text-secondary)] hover:bg-[var(--k3-bg-hover)] hover:text-[var(--k3-text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {confirmDiscardOpen ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/35 bg-amber-500/10 px-5 py-2.5 text-xs text-amber-200">
          <span>
            {t(
              "You have unsaved SKILL.md edits. Discard changes and close?",
              "Ada perubahan SKILL.md yang belum disimpan. Buang perubahan dan tutup?",
            )}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setConfirmDiscardOpen(false)}
              className="k3-cta-secondary rounded-lg px-2.5 py-1 text-[11px]"
            >
              {t("Keep editing", "Lanjut edit")}
            </button>
            <button
              type="button"
              onClick={() => {
                setConfirmDiscardOpen(false);
                onClose();
              }}
              className="rounded-lg border border-rose-500/50 bg-rose-600/30 px-2.5 py-1 text-[11px] font-semibold text-rose-100 hover:bg-rose-600/50"
            >
              {t("Discard & close", "Buang & tutup")}
            </button>
          </div>
        </div>
      ) : null}

      {/* Tab & Quick Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--k3-border-subtle)] px-5 py-2.5">
        <K3SegmentControl
          value={tab}
          onChange={setTab}
          options={[
            { id: "editor", label: t("SKILL.md Editor", "Editor SKILL.md") },
            {
              id: "revisions",
              label: `${t("Revisions", "Revisi")} (${detail?.revisions.length ?? 0})`,
            },
            { id: "test", label: t("Test Skill", "Uji Skill") },
          ]}
        />

        {detail ? (
          <div className="flex items-center gap-2 text-[11px]">
            <span
              className={`inline-flex items-center gap-1 rounded-[7px] border px-2 py-0.5 font-medium ${
                detail.securityPassed
                  ? "border-[#2CE58B]/35 bg-[#2CE58B]/10 text-[#2CE58B]"
                  : "border-[#E5484D]/40 bg-[#E5484D]/15 text-[#E5484D]"
              }`}
            >
              {detail.securityPassed ? (
                <ShieldCheck className="h-3 w-3" />
              ) : (
                <AlertTriangle className="h-3 w-3" />
              )}
              {detail.securityPassed
                ? t("Security OK", "Keamanan OK")
                : t("Security Alert", "Peringatan Keamanan")}
            </span>
            <button
              type="button"
              onClick={() => void handleTogglePin()}
              disabled={saving || detail.readOnly}
              className="k3-cta-secondary inline-flex items-center gap-1 px-2.5 py-1 disabled:opacity-50"
            >
              {detail.pinned ? <PinOff className="h-3 w-3" /> : <Pin className="h-3 w-3" />}
              {detail.pinned ? t("Unpin", "Lepas") : t("Pin", "Sematkan")}
            </button>
            {detail.archived && !detail.readOnly ? (
              <button
                type="button"
                onClick={() => void handleRestoreArchived()}
                disabled={saving}
                className="inline-flex items-center gap-1 rounded-[8px] border border-[#5E6AD2]/40 bg-[#5E6AD2]/15 px-2.5 py-1 text-[#8A94E8] hover:bg-[#5E6AD2]/25"
              >
                <ArchiveRestore className="h-3 w-3" />
                {t("Restore", "Pulihkan")}
              </button>
            ) : null}
            {!detail.readOnly ? (
              <button
                type="button"
                onClick={() => setConfirmDeleteOpen((v) => !v)}
                disabled={saving || deleting}
                className="inline-flex items-center gap-1 rounded-[8px] border border-[#E5484D]/35 bg-[#E5484D]/10 px-2.5 py-1 text-[#E5484D] hover:bg-[#E5484D]/20 disabled:opacity-50"
              >
                <Trash2 className="h-3 w-3" />
                {t("Delete", "Hapus")}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      {confirmDeleteOpen && detail && !detail.readOnly ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rose-500/35 bg-rose-500/10 px-5 py-2.5 text-xs text-rose-200">
          <span>
            {t(
              `Permanently delete "${detail.name}" and its bundled files?`,
              `Hapus permanen "${detail.name}" beserta berkas tambahannya?`,
            )}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setConfirmDeleteOpen(false)}
              className="k3-cta-secondary rounded-lg px-2.5 py-1 text-[11px]"
            >
              {t("Cancel", "Batal")}
            </button>
            <button
              type="button"
              disabled={deleting}
              onClick={() => void handleDeleteSkill()}
              className="rounded-lg border border-rose-500/50 bg-rose-600/40 px-2.5 py-1 text-[11px] font-semibold text-rose-100 hover:bg-rose-600/60 disabled:opacity-50"
            >
              {deleting ? t("Deleting...", "Menghapus...") : t("Delete permanently", "Hapus permanen")}
            </button>
          </div>
        </div>
      ) : null}

      {detail?.readOnly ? (
        <div className="flex items-center gap-2 border-b border-sky-500/30 bg-sky-500/10 px-5 py-2 text-xs text-sky-200">
          <Lock className="h-3.5 w-3.5 shrink-0" />
          <span>
            {t(
              "Read-only plugin skill. Inspect instructions or run a smoke test; edits must be made in the plugin package.",
              "Skill plugin hanya-baca. Anda dapat melihat instruksi atau menguji coba; perubahan harus dilakukan di paket plugin.",
            )}
          </span>
        </div>
      ) : null}

      {/* Body */}
      <div className="min-h-0 flex-1 overflow-y-auto p-5 space-y-4">
        {detail ? (
          <div className="k3-surface flex flex-wrap items-center gap-2 px-3.5 py-2 text-[11px]">
            <span className="text-[var(--k3-text-secondary)]">
              {t("Uses", "Dipakai")}:{" "}
              <strong className="font-mono font-semibold text-[var(--k3-text-primary)]">
                {detail.useCount}
              </strong>
            </span>
            <span className="text-[var(--k3-border-strong)]">·</span>
            <span className="text-[var(--k3-text-secondary)]">
              {t("Effectiveness", "Efektivitas")}:{" "}
              <strong
                className={`font-mono font-semibold ${
                  detail.effectivenessRate === null
                    ? "text-[var(--k3-text-tertiary)]"
                    : detail.effectivenessRate >= 80
                      ? "text-[#2CE58B]"
                      : detail.effectivenessRate >= 50
                        ? "text-[#FF9829]"
                        : "text-[#E5484D]"
                }`}
              >
                {detail.effectivenessRate !== null ? (
                  <span className="inline-flex items-center gap-1">
                    <span>{detail.effectivenessRate}%</span>
                    <span className="inline-flex items-center gap-0.5 text-[#2CE58B]">
                      ({detail.successCount}
                      <Check className="h-3 w-3" />
                    </span>
                    <span className="text-[var(--k3-text-tertiary)]">/</span>
                    <span className="inline-flex items-center gap-0.5 text-[#E5484D]">
                      {detail.failCount}
                      <X className="h-3 w-3" />)
                    </span>
                  </span>
                ) : (
                  t("No tracked turns yet", "Belum ada hasil tercatat")
                )}
              </strong>
            </span>
            <span className="text-[var(--k3-border-strong)]">·</span>
            <K3StatusBadge
              variant={
                detail.maturity === "quarantined" ? "danger" : detail.maturity === "draft" ? "warn" : "safe"
              }
            >
              {detail.origin === "auto-learned"
                ? detail.maturity === "verified"
                  ? t("Auto-Learned · Verified", "Auto-Belajar · Teruji")
                  : detail.maturity === "quarantined"
                    ? t("Auto-Learned · Needs Review", "Auto-Belajar · Perlu Revisi")
                    : t("Auto-Learned · Draft", "Auto-Belajar · Draft")
                : detail.maturity === "quarantined"
                  ? t("Needs Review", "Perlu Revisi")
                  : t("Verified", "Teruji")}
            </K3StatusBadge>
            <span className="text-[var(--k3-border-strong)]">·</span>
            <span className="text-[var(--k3-text-secondary)]">
              {t("Avg Tokens/Turn", "Rata-rata Token/Turn")}:{" "}
              <strong className="font-mono font-semibold text-[var(--k3-text-primary)]">
                {detail.avgTokensPerTurn > 0 ? detail.avgTokensPerTurn.toLocaleString() : "—"}
              </strong>
            </span>
          </div>
        ) : null}
        {error ? (
          <div className="rounded-[10px] border border-[#E5484D]/40 bg-[#E5484D]/10 px-3 py-2 text-xs text-[#E5484D]">
            {error}
          </div>
        ) : null}
        {statusMessage ? (
          <div className="rounded-[10px] border border-[#2CE58B]/40 bg-[#2CE58B]/10 px-3 py-2 text-xs text-[#2CE58B]">
            {statusMessage}
          </div>
        ) : null}

        {loading ? (
          <div className="py-12 text-center text-xs text-[var(--k3-text-secondary)]">
            {t("Loading Skill Studio...", "Memuat Studio Skill...")}
          </div>
        ) : tab === "editor" ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!saving && contentDraft.trim()) void handleSave();
            }}
            className="space-y-3"
          >
            {!detail && !skillPath ? (
              <div className="k3-surface space-y-3 rounded-[10px] p-3.5">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="skill-studio-title" className="k3-eyebrow mb-1 block">
                      {t("Skill Name", "Nama Skill")}
                    </label>
                    <input
                      id="skill-studio-title"
                      type="text"
                      value={newTitleDraft}
                      onChange={(e) => {
                        const val = e.target.value;
                        setNewTitleDraft(val);
                        const autoSlug = val
                          .toLowerCase()
                          .replace(/[^a-z0-9-]+/g, "-")
                          .replace(/^-+|-+$/g, "");
                        if (autoSlug) setSlugDraft(autoSlug);
                        applyQuickCreateMetadata({ title: val });
                      }}
                      placeholder="API Code Reviewer"
                      className="k3-input w-full px-3 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label htmlFor="skill-studio-slug" className="k3-eyebrow mb-1 block">
                      {t("Skill Slug (folder name)", "Slug Skill (nama folder)")}
                    </label>
                    <input
                      id="skill-studio-slug"
                      type="text"
                      value={slugDraft}
                      onChange={(e) => setSlugDraft(e.target.value)}
                      placeholder="my-custom-skill"
                      className="k3-input w-full px-3 py-1.5 font-mono text-xs"
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="skill-studio-desc" className="k3-eyebrow mb-1 block">
                    {t(
                      "Trigger Description (when agents should activate this skill)",
                      "Deskripsi Pemicu (kapan agen mengaktifkan skill ini)",
                    )}
                  </label>
                  <input
                    id="skill-studio-desc"
                    type="text"
                    value={newDescDraft}
                    onChange={(e) => {
                      setNewDescDraft(e.target.value);
                      applyQuickCreateMetadata({ description: e.target.value });
                    }}
                    placeholder={t(
                      "Use when reviewing REST API endpoints...",
                      "Gunakan saat meninjau endpoint REST API...",
                    )}
                    className="k3-input w-full px-3 py-1.5 text-xs"
                  />
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label htmlFor="skill-studio-scope" className="k3-eyebrow mb-1 block">
                      {t("Scope (Shared or Agent)", "Cakupan (Bersama atau Agen)")}
                    </label>
                    <select
                      id="skill-studio-scope"
                      value={scopeAgentId}
                      onChange={(e) => setScopeAgentId(e.target.value)}
                      className="k3-input w-full px-3 py-1.5 text-xs"
                    >
                      <option value="">{t("Shared across all agents", "Bersama untuk semua agen")}</option>
                      {agents.map((a) => (
                        <option key={a.id} value={a.id}>
                          {t("Agent only:", "Khusus agen:")} {a.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="skill-studio-category" className="k3-eyebrow mb-1 block">
                      {t("Category", "Kategori")}
                    </label>
                    <input
                      id="skill-studio-category"
                      type="text"
                      value={newCategoryDraft}
                      onChange={(e) => {
                        setNewCategoryDraft(e.target.value);
                        applyQuickCreateMetadata({ category: e.target.value });
                      }}
                      placeholder="Development"
                      className="k3-input w-full px-3 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label htmlFor="skill-studio-tools" className="k3-eyebrow mb-1 block">
                      {t("Allowed Tools (optional)", "Alat Diizinkan (opsional)")}
                    </label>
                    <input
                      id="skill-studio-tools"
                      type="text"
                      value={newAllowedToolsDraft}
                      onChange={(e) => {
                        setNewAllowedToolsDraft(e.target.value);
                        applyQuickCreateMetadata({ allowedTools: e.target.value });
                      }}
                      placeholder="read_file, shell_exec"
                      className="k3-input w-full px-3 py-1.5 font-mono text-xs"
                    />
                  </div>
                </div>
              </div>
            ) : null}

            {detail?.bundledFiles && detail.bundledFiles.length > 0 ? (
              <div className="k3-surface space-y-1.5 rounded-[10px] p-3">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--k3-text-primary)]">
                  <FileCode2 className="h-3.5 w-3.5 text-sky-400" />
                  <span>
                    {t(
                      `Bundled Package Files (${detail.bundledFiles.length})`,
                      `Berkas Paket Terlampir (${detail.bundledFiles.length})`,
                    )}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {detail.bundledFiles.map((bf) => (
                    <span
                      key={bf.relativePath}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-pane)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--k3-text-secondary)]"
                    >
                      <span>{bf.relativePath}</span>
                      <span className="text-[var(--k3-text-tertiary)]">
                        {bf.sizeBytes >= 1024 ? `${(bf.sizeBytes / 1024).toFixed(1)}KB` : `${bf.sizeBytes}B`}
                      </span>
                    </span>
                  ))}
                </div>
              </div>
            ) : null}

            {activeFindings.length > 0 ? (
              <div className="space-y-1 rounded-[10px] border border-[#FF9829]/35 bg-[#FF9829]/10 p-3">
                <div className="text-[11px] font-semibold text-[#FF9829]">
                  {t("Security Scan Findings", "Temuan Pemindaian Keamanan")}
                </div>
                {activeFindings.map((f, i) => (
                  <div key={`${f.id}-${i}`} className="text-[11px] text-[#FF9829]">
                    • [{f.severity}] {f.message}
                  </div>
                ))}
              </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center rounded-lg border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-sidebar)] p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setEditorView("edit")}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition ${
                    editorView === "edit"
                      ? "bg-[var(--k3-bg-elevated)] text-[var(--k3-text-primary)] shadow-xs"
                      : "text-[var(--k3-text-secondary)] hover:text-[var(--k3-text-primary)]"
                  }`}
                >
                  <Pencil className="h-3 w-3" />
                  {t("Edit", "Edit")}
                </button>
                <button
                  type="button"
                  onClick={() => setEditorView("split")}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition ${
                    editorView === "split"
                      ? "bg-[var(--k3-bg-elevated)] text-[var(--k3-text-primary)] shadow-xs"
                      : "text-[var(--k3-text-secondary)] hover:text-[var(--k3-text-primary)]"
                  }`}
                >
                  <Columns2 className="h-3 w-3" />
                  {t("Split", "Belah Dua")}
                </button>
                <button
                  type="button"
                  onClick={() => setEditorView("preview")}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition ${
                    editorView === "preview"
                      ? "bg-[var(--k3-bg-elevated)] text-[var(--k3-text-primary)] shadow-xs"
                      : "text-[var(--k3-text-secondary)] hover:text-[var(--k3-text-primary)]"
                  }`}
                >
                  <Eye className="h-3 w-3" />
                  {t("Preview", "Pratinjau")}
                </button>
              </div>
              <span className="font-mono text-[10.5px] text-[var(--k3-text-tertiary)]">
                {contentDraft.length.toLocaleString()} {t("chars", "karakter")} · {lineCount}{" "}
                {t("lines", "baris")}
              </span>
            </div>

            <div
              className={editorView === "split" ? "grid grid-cols-1 gap-3 md:grid-cols-2" : "flex flex-col"}
            >
              {editorView !== "preview" ? (
                <textarea
                  aria-label="SKILL.md content"
                  rows={fullscreen ? 24 : 15}
                  value={contentDraft}
                  onChange={(e) => setContentDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (isSubmitShortcut(e)) {
                      e.preventDefault();
                      e.currentTarget.form?.requestSubmit();
                    }
                  }}
                  className="k3-input w-full p-3 font-mono text-xs leading-relaxed"
                />
              ) : null}
              {editorView !== "edit" ? (
                <div
                  className={`k3-surface overflow-y-auto rounded-[10px] p-4 text-xs ${
                    fullscreen ? "max-h-[56vh]" : "max-h-[340px]"
                  }`}
                >
                  <MarkdownBody content={contentDraft} />
                </div>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={noteDraft}
                onChange={(e) => setNoteDraft(e.target.value)}
                placeholder={t("Revision note (optional)...", "Catatan revisi (opsional)...")}
                className="k3-input min-w-0 flex-1 px-3 py-1.5 text-xs"
              />
              <button
                type="submit"
                disabled={saving || detail?.readOnly || !contentDraft.trim()}
                className="k3-cta-primary inline-flex items-center gap-1.5 px-4 py-1.5 text-xs disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {saving ? t("Saving...", "Menyimpan...") : t("Save Revision", "Simpan Revisi")}
              </button>
            </div>
          </form>
        ) : tab === "revisions" ? (
          <div className="space-y-2.5">
            {!detail || detail.revisions.length === 0 ? (
              <div className="k3-surface px-4 py-8 text-center text-xs text-[var(--k3-text-tertiary)]">
                {t(
                  "No recorded revisions yet. Save edits in Skill Studio to create a revision ledger.",
                  "Belum ada catatan revisi. Simpan perubahan untuk membuat riwayat revisi.",
                )}
              </div>
            ) : (
              <div className="k3-surface divide-y divide-[var(--k3-border-subtle)] overflow-hidden">
                {detail.revisions.map((rev) => (
                  <div key={rev.id} className="space-y-2 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs">
                        <History className="h-3.5 w-3.5 text-[#5E6AD2]" />
                        <span className="rounded border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-pane)] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[var(--k3-text-primary)]">
                          {rev.action}
                        </span>
                        <span className="text-[var(--k3-text-secondary)]">{rev.note || rev.slug}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[10px] text-[var(--k3-text-tertiary)]">
                          {new Date(rev.timestamp).toLocaleString()}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleRollback(rev.id)}
                          disabled={saving}
                          className="inline-flex items-center gap-1 rounded-[7px] border border-[#FF9829]/40 bg-[#FF9829]/15 px-2.5 py-1 text-[11px] font-medium text-[#FF9829] hover:bg-[#FF9829]/25"
                        >
                          <RotateCcw className="h-3 w-3" />
                          {t("Rollback", "Kembalikan")}
                        </button>
                      </div>
                    </div>
                    {rev.afterPreview || rev.beforePreview
                      ? (() => {
                          const fullPreview = rev.afterPreview ?? rev.beforePreview ?? "";
                          const isExpanded = expandedRevisionIds.has(rev.id);
                          const isLong = fullPreview.length > 600;
                          return (
                            <div className="space-y-1">
                              <pre
                                className={`overflow-y-auto rounded-[8px] border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-pane)] p-2 font-mono text-[10.5px] whitespace-pre-wrap text-[var(--k3-text-secondary)] ${
                                  isExpanded ? "max-h-[420px]" : "max-h-36"
                                }`}
                              >
                                {isExpanded || !isLong ? fullPreview : `${fullPreview.slice(0, 600)}…`}
                              </pre>
                              {isLong ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedRevisionIds((prev) => {
                                      const next = new Set(prev);
                                      if (next.has(rev.id)) next.delete(rev.id);
                                      else next.add(rev.id);
                                      return next;
                                    })
                                  }
                                  className="text-[10.5px] font-medium text-sky-400 hover:text-sky-300"
                                >
                                  {isExpanded
                                    ? t("Show less", "Ringkas")
                                    : t(
                                        `Show full revision (${fullPreview.length.toLocaleString()} chars)`,
                                        `Lihat revisi penuh (${fullPreview.length.toLocaleString()} karakter)`,
                                      )}
                                </button>
                              ) : null}
                            </div>
                          );
                        })()
                      : null}
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {!detail && !skillPath ? (
              <div className="k3-surface px-4 py-8 text-center text-xs text-[var(--k3-text-secondary)]">
                {t(
                  "Save this new skill first before running a test.",
                  "Simpan skill baru ini dulu sebelum menjalankan uji coba.",
                )}
              </div>
            ) : (
              <>
                {parsedPlaybook ? (
                  <div className="k3-surface space-y-2.5 rounded-[10px] border border-sky-500/30 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
                          {t(
                            "Deterministic Browser Replay (0 LLM Tokens)",
                            "Replay Browser Deterministik (0 Token LLM)",
                          )}
                        </div>
                        <div className="text-[11px] text-[var(--k3-text-tertiary)]">
                          {t(
                            `${parsedPlaybook.steps.length} recorded steps with fallback selectors & 1-step DOM Auto-Repair`,
                            `${parsedPlaybook.steps.length} langkah terekam dengan selektor cadangan & Auto-Repair DOM 1 langkah`,
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={replaying || !(detail?.path ?? skillPath)}
                        onClick={() => {
                          const targetPath = detail?.path ?? skillPath;
                          if (!targetPath) return;
                          setReplaying(true);
                          setError(null);
                          void window.sapbot
                            .runRecordedBrowserSkill({
                              skillPath: targetPath,
                              ...(testAgentId ? { agentId: testAgentId } : {}),
                              variables: replayVars,
                              resumeFromStep: 0,
                              autoRepair: true,
                              autoApplyRepair: false,
                            })
                            .then((res) => setReplayResult(res))
                            .catch((err) => setError(err instanceof Error ? err.message : String(err)))
                            .finally(() => setReplaying(false));
                        }}
                        className="k3-cta-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs disabled:opacity-50"
                      >
                        <Play className="h-3.5 w-3.5" />
                        {replaying
                          ? t("Replaying...", "Menjalankan...")
                          : t("Run Deterministic Replay", "Jalankan Replay Deterministik")}
                      </button>
                    </div>

                    {(parsedPlaybook.parameters ?? []).length > 0 ? (
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {parsedPlaybook.parameters.map((param) => (
                          <div key={param.key}>
                            <label htmlFor={`replay-param-${param.key}`} className="k3-eyebrow mb-0.5 block">
                              {param.label} (<span className="font-mono">{param.key}</span>)
                            </label>
                            <input
                              id={`replay-param-${param.key}`}
                              type={param.sensitive ? "password" : "text"}
                              value={replayVars[param.key] ?? ""}
                              onChange={(e) =>
                                setReplayVars((prev) => ({ ...prev, [param.key]: e.target.value }))
                              }
                              placeholder={param.defaultValue || param.key}
                              className="k3-input w-full px-2.5 py-1 text-xs"
                            />
                          </div>
                        ))}
                      </div>
                    ) : null}

                    {replayResult ? (
                      <div
                        className={`space-y-2 rounded-lg border p-2.5 text-xs ${
                          replayResult.ok
                            ? "border-[#2CE58B]/35 bg-[#2CE58B]/[0.07]"
                            : "border-amber-500/35 bg-amber-500/[0.08]"
                        }`}
                      >
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-semibold">
                            {replayResult.ok
                              ? t(
                                  `Passed (${replayResult.completedSteps}/${replayResult.totalSteps} steps)`,
                                  `Berhasil (${replayResult.completedSteps}/${replayResult.totalSteps} langkah)`,
                                )
                              : t(
                                  `Stopped at step ${(replayResult.failedAtStep ?? 0) + 1}`,
                                  `Berhenti di langkah ${(replayResult.failedAtStep ?? 0) + 1}`,
                                )}
                          </span>
                          <span className="font-mono text-[var(--k3-text-tertiary)]">
                            {replayResult.durationMs}ms · 0 LLM tokens
                          </span>
                        </div>
                        {replayResult.error ? (
                          <div className="text-[11px] text-[#E5484D]">{replayResult.error}</div>
                        ) : null}
                        <div className="flex flex-wrap gap-1">
                          {replayResult.stepLogs.map((log) => (
                            <span
                              key={`${log.stepIndex}-${log.status}`}
                              className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                                log.status === "ok"
                                  ? "bg-emerald-500/20 text-emerald-300"
                                  : log.status === "repaired"
                                    ? "bg-sky-500/20 text-sky-300"
                                    : log.status === "skipped"
                                      ? "bg-white/10 text-[var(--k3-text-tertiary)]"
                                      : "bg-rose-500/20 text-rose-300"
                              }`}
                            >
                              #{log.stepIndex + 1} {log.kind}: {log.status}
                            </span>
                          ))}
                        </div>
                        {replayResult.failedAtStep !== null ? (
                          <button
                            type="button"
                            disabled={replaying || !(detail?.path ?? skillPath)}
                            onClick={() => {
                              const targetPath = detail?.path ?? skillPath;
                              if (!targetPath) return;
                              setReplaying(true);
                              setError(null);
                              void window.sapbot
                                .runRecordedBrowserSkill({
                                  skillPath: targetPath,
                                  ...(testAgentId ? { agentId: testAgentId } : {}),
                                  variables: replayVars,
                                  resumeFromStep: replayResult.failedAtStep ?? 0,
                                  autoRepair: true,
                                  autoApplyRepair: false,
                                })
                                .then((res) => setReplayResult(res))
                                .catch((err) => setError(err instanceof Error ? err.message : String(err)))
                                .finally(() => setReplaying(false));
                            }}
                            className="k3-cta-secondary inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold"
                          >
                            <Play className="h-3 w-3" />
                            {t(
                              `Resume from step ${replayResult.failedAtStep + 1}`,
                              `Lanjutkan dari langkah ${replayResult.failedAtStep + 1}`,
                            )}
                          </button>
                        ) : null}
                        {replayResult.repairedPatches.length > 0 ? (
                          <div className="space-y-1.5 border-t border-white/10 pt-2">
                            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-sky-300">
                              <Wrench className="h-3.5 w-3.5" />
                              {t(
                                `Auto-Repair detected ${replayResult.repairedPatches.length} drifted selector(s)`,
                                `Auto-Repair mendeteksi ${replayResult.repairedPatches.length} selektor berubah`,
                              )}
                            </div>
                            {replayResult.repairedPatches.map((p) => (
                              <div
                                key={`${p.stepIndex}-${p.newSelector}`}
                                className="font-mono text-[10px] text-[var(--k3-text-secondary)]"
                              >
                                Step #{p.stepIndex + 1} ({p.strategy}): {p.oldSelector} → {p.newSelector}
                              </div>
                            ))}
                            {replayResult.patchApplied ? (
                              <div className="inline-flex items-center gap-1 text-[11px] text-[#2CE58B]">
                                <Check className="h-3.5 w-3.5" />
                                {t(
                                  "Auto-repair patch saved to SKILL.md",
                                  "Patch perbaikan disimpan ke SKILL.md",
                                )}
                              </div>
                            ) : (
                              <button
                                type="button"
                                disabled={applyingReplayPatch || !(detail?.path ?? skillPath)}
                                onClick={() => {
                                  const targetPath = detail?.path ?? skillPath;
                                  if (!targetPath) return;
                                  setApplyingReplayPatch(true);
                                  setError(null);
                                  void window.sapbot
                                    .applyRecordedSkillRepair({
                                      skillPath: targetPath,
                                      patches: replayResult.repairedPatches,
                                    })
                                    .then((updated) => {
                                      setDetail(updated);
                                      setContentDraft(updated.content);
                                      setReplayResult((prev) =>
                                        prev ? { ...prev, patchApplied: true } : prev,
                                      );
                                      onSaved?.(updated);
                                      setStatusMessage(
                                        t(
                                          "Auto-repair patch applied to SKILL.md!",
                                          "Patch perbaikan otomatis diterapkan ke SKILL.md!",
                                        ),
                                      );
                                    })
                                    .catch((err) =>
                                      setError(err instanceof Error ? err.message : String(err)),
                                    )
                                    .finally(() => setApplyingReplayPatch(false));
                                }}
                                className="k3-cta-primary inline-flex items-center gap-1.5 px-3 py-1 text-[11px] disabled:opacity-50"
                              >
                                <Wrench className="h-3 w-3" />
                                {applyingReplayPatch
                                  ? t("Applying...", "Menerapkan...")
                                  : t("Apply Auto-Repair Patch to SKILL.md", "Terapkan Patch ke SKILL.md")}
                              </button>
                            )}
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                ) : null}

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label htmlFor="skill-studio-test-agent" className="k3-eyebrow mb-1 block">
                      {t("Test Agent", "Agen Penguji")}
                    </label>
                    <select
                      id="skill-studio-test-agent"
                      value={testAgentId}
                      onChange={(e) => setTestAgentId(e.target.value)}
                      className="k3-input w-full px-2.5 py-1.5 text-xs"
                    >
                      {agents.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name} ({a.model || a.providerId})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label htmlFor="skill-studio-test-prompt" className="k3-eyebrow mb-1 block">
                      {t("Smoke Test Prompt", "Prompt Uji Coba")}
                    </label>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!testing && testAgentId && testPrompt.trim()) void handleRunTest();
                      }}
                      className="flex gap-2"
                    >
                      <input
                        id="skill-studio-test-prompt"
                        type="text"
                        value={testPrompt}
                        onChange={(e) => setTestPrompt(e.target.value)}
                        placeholder={t(
                          "Ask the agent to follow this skill...",
                          "Minta agen menjalankan skill ini...",
                        )}
                        className="k3-input min-w-0 flex-1 px-3 py-1.5 text-xs"
                      />
                      <button
                        type="submit"
                        disabled={testing || !testAgentId || !testPrompt.trim()}
                        className="k3-cta-primary inline-flex shrink-0 items-center gap-1.5 px-3.5 py-1.5 text-xs disabled:opacity-50"
                      >
                        <Play className="h-3.5 w-3.5" />
                        {testing ? t("Running...", "Menguji...") : t("Run Test", "Uji Sekarang")}
                      </button>
                    </form>
                  </div>
                </div>

                {testResult ? (
                  <div
                    className={`rounded-[10px] border p-3.5 space-y-2 ${
                      testResult.ok
                        ? "border-[#2CE58B]/35 bg-[#2CE58B]/[0.07]"
                        : "border-[#E5484D]/35 bg-[#E5484D]/[0.07]"
                    }`}
                  >
                    <div className="flex items-center justify-between text-[11px]">
                      <span
                        className={`inline-flex items-center gap-1.5 font-semibold ${
                          testResult.ok ? "text-[#2CE58B]" : "text-[#E5484D]"
                        }`}
                      >
                        <K3StatusDot tone={testResult.ok ? "healthy" : "danger"} />
                        {testResult.ok ? t("Test Passed", "Uji Berhasil") : t("Test Failed", "Uji Gagal")}
                      </span>
                      <span className="font-mono text-[var(--k3-text-tertiary)]">
                        {testResult.durationMs}ms
                      </span>
                    </div>
                    {testResult.error ? (
                      <div className="text-xs text-[#E5484D]">{testResult.error}</div>
                    ) : (
                      <pre className="max-h-64 overflow-y-auto whitespace-pre-wrap text-xs leading-relaxed text-[var(--k3-text-primary)]">
                        {testResult.output}
                      </pre>
                    )}
                  </div>
                ) : null}
              </>
            )}
          </div>
        )}
      </div>
    </MotionDialog>
  );
}
