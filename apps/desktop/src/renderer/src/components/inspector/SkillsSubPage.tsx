import type { Agent, SkillSummary } from "@sapbot/contracts";
import { BookOpen, Pencil, Plus } from "lucide-react";
import { useState } from "react";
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

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between">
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

      {skills.map((skill) => (
        <button
          key={skill.path}
          type="button"
          onClick={() => {
            setStudioSkillPath(skill.path);
            setStudioOpen(true);
          }}
          className="k3-surface k3-row-hover w-full rounded-xl p-3 text-left transition hover:border-amber-500/40"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="flex min-w-0 flex-1 items-center gap-1.5 text-xs font-semibold text-[var(--k3-text-primary)]">
              <BookOpen className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
              <span className="truncate">{skill.name}</span>
            </span>
            <div className="flex shrink-0 items-center gap-1.5">
              <Pencil className="h-3 w-3 text-[var(--k3-text-tertiary)]" />
              <span className="rounded-full border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-elevated)] px-2 py-0.5 text-[10px] uppercase text-[var(--k3-text-tertiary)]">
                {skill.scope}
              </span>
            </div>
          </div>
          <p className="mt-1.5 text-xs text-[var(--k3-text-tertiary)]">{skill.description}</p>
        </button>
      ))}

      <SkillStudioModal
        open={studioOpen}
        skillPath={studioSkillPath}
        agents={allAgents}
        defaultAgentId={agentId}
        onClose={() => setStudioOpen(false)}
        onSaved={() => {
          void onReloadSkills?.();
        }}
      />
    </div>
  );
}
