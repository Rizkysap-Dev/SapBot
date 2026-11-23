import type { SkillSummary } from "@sapbot/contracts";
import { BookOpen } from "lucide-react";

export interface SkillsSubPageProps {
  skills: SkillSummary[];
}

export function SkillsSubPage({ skills }: SkillsSubPageProps) {
  return (
    <div className="space-y-2.5">
      {skills.map((skill) => (
        <div key={skill.path} className="sapbot-matte-card rounded-xl border p-3">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-100">
              <BookOpen className="h-3.5 w-3.5 text-emerald-400" />
              {skill.name}
            </span>
            <span className="sapbot-matte-inset rounded-full border px-2 py-0.5 text-[10px] uppercase text-slate-400">
              {skill.scope}
            </span>
          </div>
          <p className="mt-1.5 text-xs text-slate-400">{skill.description}</p>
        </div>
      ))}
    </div>
  );
}
