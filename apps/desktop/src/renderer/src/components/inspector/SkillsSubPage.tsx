import type { Agent, SkillMergePreview, SkillOverlapPair, SkillSummary } from "@sapbot/contracts";
import { BookOpen, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useI18n } from "../../i18n";
import { SkillStudioModal } from "../SkillStudioModal.js";

export interface SkillsSubPageProps {
  skills: SkillSummary[];
  agentId?: string;
  allAgents?: Agent[];
  onReloadSkills?: () => Promise<void> | void;
}

export function SkillsSubPage({ skills, agentId, allAgents = [], onReloadSkills }: SkillsSubPageProps) {
  const { t } = useI18n();
  const [studioOpen, setStudioOpen] = useState(false);
  const [studioSkillPath, setStudioSkillPath] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null);
  const [deletingPath, setDeletingPath] = useState<string | null>(null);
  const [overlapPairs, setOverlapPairs] = useState<SkillOverlapPair[]>([]);
  const [mergePreview, setMergePreview] = useState<SkillMergePreview | null>(null);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void window.sapbot
      .listSkillOverlapPairs()
      .then((pairs) => {
        if (!cancelled) setOverlapPairs(pairs);
      })
      .catch(() => {
        if (!cancelled) setOverlapPairs([]);
      });
    return () => {
      cancelled = true;
    };
  }, [skills]);

  const filteredSkills = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return skills;
    return skills.filter(
      (sk) =>
        sk.name.toLowerCase().includes(q) ||
        sk.description.toLowerCase().includes(q) ||
        (sk.category ?? "").toLowerCase().includes(q),
    );
  }, [skills, query]);

  const handleDeleteSkill = async (skillPath: string) => {
    setDeletingPath(skillPath);
    try {
      await window.sapbot.deleteSkill(skillPath);
      setConfirmDeletePath(null);
      await onReloadSkills?.();
    } finally {
      setDeletingPath(null);
    }
  };

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] text-[var(--k3-text-tertiary)]">
          {t(
            "Click a skill to inspect, edit, or test in Skill Studio.",
            "Klik skill untuk edit atau uji di Studio Skill.",
          )}
        </span>
        <button
          type="button"
          onClick={() => {
            setStudioSkillPath(null);
            setStudioOpen(true);
          }}
          className="k3-cta-secondary inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium hover:border-amber-500/40"
        >
          <Plus className="h-3 w-3" />
          {t("New Skill", "Skill Baru")}
        </button>
      </div>

      {skills.length > 3 ? (
        <div className="relative">
          <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-[var(--k3-text-tertiary)]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("Filter skills...", "Filter skill...")}
            className="k3-input w-full rounded-lg py-1.5 pr-2.5 pl-8 text-xs"
          />
        </div>
      ) : null}

      {overlapPairs.length > 0 ? (
        <div className="k3-surface space-y-2 rounded-xl p-3">
          <div className="text-[11px] font-semibold text-[var(--k3-text-primary)]">
            {t("Skill Review", "Tinjauan Skill")}
          </div>
          {overlapPairs.slice(0, 5).map((pair) => (
            <div key={`${pair.leftPath}:${pair.rightPath}`} className="space-y-1">
              <div className="text-[11px] text-[var(--k3-text-secondary)]">
                {pair.leftName} ↔ {pair.rightName} · {pair.overlapPercent}% overlap
                {pair.leftSlug || pair.rightSlug ? ` · ${pair.leftSlug} / ${pair.rightSlug}` : ""}
              </div>
              <button
                type="button"
                disabled={reviewBusy}
                onClick={() => {
                  setReviewBusy(true);
                  setReviewError(null);
                  void window.sapbot
                    .previewSkillMerge(pair.leftPath, pair.rightPath)
                    .then(setMergePreview)
                    .catch((err) =>
                      setReviewError(err instanceof Error ? err.message : "Failed to preview skill merge"),
                    )
                    .finally(() => setReviewBusy(false));
                }}
                className="k3-cta-secondary rounded px-2 py-0.5 text-[10.5px]"
              >
                {t("Preview merge", "Pratinjau gabung")}
              </button>
            </div>
          ))}
          {mergePreview ? (
            <div className="space-y-1 rounded-lg border border-[var(--k3-border-subtle)] p-2 text-[11px]">
              <div>
                {t("Keep", "Pertahankan")}: {mergePreview.keepName}
              </div>
              <div>
                {t("Archive", "Arsipkan")}: {mergePreview.archiveName}
              </div>
              {mergePreview.diffLines.map((line, idx) => (
                <div key={`${idx}-${line}`} className="font-mono text-[10px] text-[var(--k3-text-tertiary)]">
                  {line}
                </div>
              ))}
              {mergePreview.blockReason ? (
                <div className="text-[var(--k3-warn)]">{mergePreview.blockReason}</div>
              ) : (
                <button
                  type="button"
                  disabled={reviewBusy || !mergePreview.canArchive}
                  onClick={() => {
                    setReviewBusy(true);
                    setReviewError(null);
                    void window.sapbot
                      .confirmSkillMerge({
                        keepPath: mergePreview.keepPath,
                        archivePath: mergePreview.archivePath,
                        confirm: true,
                      })
                      .then(async () => {
                        setMergePreview(null);
                        await onReloadSkills?.();
                        setOverlapPairs(await window.sapbot.listSkillOverlapPairs());
                      })
                      .catch((err) =>
                        setReviewError(
                          err instanceof Error ? err.message : "Failed to archive overlapping skill",
                        ),
                      )
                      .finally(() => setReviewBusy(false));
                  }}
                  className="k3-cta-primary rounded px-2 py-0.5 text-[10.5px] font-semibold"
                >
                  {t("Confirm archive", "Konfirmasi arsip")}
                </button>
              )}
            </div>
          ) : null}
          {reviewError ? <div className="text-[11px] text-rose-300">{reviewError}</div> : null}
        </div>
      ) : null}

      {skills.length === 0 ? (
        <div className="k3-surface rounded-xl p-4 text-center">
          <BookOpen className="mx-auto h-5 w-5 text-[var(--k3-text-tertiary)]" />
          <p className="mt-2 text-xs font-semibold text-[var(--k3-text-primary)]">
            {t("No skills installed yet", "Belum ada skill terpasang")}
          </p>
          <p className="mt-1 text-[11px] text-[var(--k3-text-secondary)]">
            {t(
              "Create a custom SKILL.md here or use '+ → Teach a task' in Chat to record a 0-token browser playbook.",
              "Buat SKILL.md kustom di sini atau gunakan '+ → Ajarkan tugas' di Chat untuk merekam playbook browser 0-token.",
            )}
          </p>
          <button
            type="button"
            onClick={() => {
              setStudioSkillPath(null);
              setStudioOpen(true);
            }}
            className="k3-cta-primary mt-2.5 inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-[11px] font-semibold"
          >
            <Plus className="h-3 w-3" />
            <span>{t("Create First Skill", "Buat Skill Pertama")}</span>
          </button>
        </div>
      ) : null}

      {filteredSkills.map((skill) => {
        const isConfirming = confirmDeletePath === skill.path;
        return (
          <div
            key={skill.path}
            className="k3-surface k3-row-hover rounded-xl p-3 transition hover:border-amber-500/40"
          >
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  setStudioSkillPath(skill.path);
                  setStudioOpen(true);
                }}
                className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs font-semibold text-[var(--k3-text-primary)]"
              >
                <BookOpen className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                <span className="truncate">{skill.name}</span>
              </button>
              <div className="flex shrink-0 items-center gap-1.5">
                {skill.category ? (
                  <span className="rounded-full border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-elevated)] px-1.5 py-0.5 text-[9.5px] text-[var(--k3-text-secondary)]">
                    {skill.category}
                  </span>
                ) : null}
                <span className="rounded-full border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-elevated)] px-2 py-0.5 text-[10px] uppercase text-[var(--k3-text-tertiary)]">
                  {skill.scope}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setStudioSkillPath(skill.path);
                    setStudioOpen(true);
                  }}
                  aria-label={t(`Edit ${skill.name}`, `Edit ${skill.name}`)}
                  className="rounded p-1 text-[var(--k3-text-tertiary)] hover:bg-[var(--k3-bg-hover)] hover:text-[var(--k3-text-primary)]"
                >
                  <Pencil className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeletePath(isConfirming ? null : skill.path)}
                  aria-label={t(`Delete ${skill.name}`, `Hapus ${skill.name}`)}
                  className="rounded p-1 text-[var(--k3-text-tertiary)] hover:bg-rose-500/15 hover:text-rose-400"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            </div>
            <p className="mt-1.5 text-xs text-[var(--k3-text-tertiary)]">{skill.description}</p>
            {isConfirming ? (
              <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-200">
                <span>{t("Delete this skill permanently?", "Hapus skill ini secara permanen?")}</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setConfirmDeletePath(null)}
                    className="k3-cta-secondary rounded px-2 py-0.5 text-[10.5px]"
                  >
                    {t("Cancel", "Batal")}
                  </button>
                  <button
                    type="button"
                    disabled={deletingPath === skill.path}
                    onClick={() => void handleDeleteSkill(skill.path)}
                    className="rounded border border-rose-500/50 bg-rose-600/35 px-2 py-0.5 text-[10.5px] font-semibold text-rose-100 hover:bg-rose-600/55 disabled:opacity-50"
                  >
                    {deletingPath === skill.path ? t("Deleting...", "Menghapus...") : t("Delete", "Hapus")}
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        );
      })}

      <SkillStudioModal
        open={studioOpen}
        skillPath={studioSkillPath}
        agents={allAgents}
        defaultAgentId={agentId}
        onClose={() => setStudioOpen(false)}
        onSaved={() => {
          void onReloadSkills?.();
        }}
        onDeleted={() => {
          void onReloadSkills?.();
        }}
      />
    </div>
  );
}
