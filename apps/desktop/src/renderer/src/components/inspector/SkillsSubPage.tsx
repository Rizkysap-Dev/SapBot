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
        <span className="text-[11px] text-slate-400">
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
          className="sapbot-matte-pill inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium text-slate-200 hover:border-amber-500/40"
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
          className="sapbot-matte-card w-full rounded-xl border p-3 text-left transition hover:border-amber-500/40"
        >
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-100">
              <BookOpen className="h-3.5 w-3.5 text-emerald-400" />
              {skill.name}
            </span>
            <div className="flex items-center gap-1.5">
              <Pencil className="h-3 w-3 text-slate-500" />
              <span className="sapbot-matte-inset rounded-full border px-2 py-0.5 text-[10px] uppercase text-slate-400">
                {skill.scope}
              </span>
            </div>
          </div>
          <p className="mt-1.5 text-xs text-slate-400">{skill.description}</p>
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
