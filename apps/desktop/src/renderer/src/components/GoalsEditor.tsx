import type { Agent, GoalItem, GoalPriority } from "@sapbot/contracts";
import { CheckCircle2, Circle, Plus, Target, Trash2 } from "lucide-react";
import { useState } from "react";
import { useI18n } from "../i18n.js";

/** Filters candidate parent agents to prevent self-links and ancestor cycles. */
export function getValidParentCandidates(agentId: string | null, allAgents: readonly Agent[]): Agent[] {
  if (!agentId) return [...allAgents];
  const childrenMap = new Map<string, string[]>();
  for (const a of allAgents) {
    if (!a.parentAgentId) continue;
    const list = childrenMap.get(a.parentAgentId) ?? [];
    list.push(a.id);
    childrenMap.set(a.parentAgentId, list);
  }
  const descendants = new Set<string>([agentId]);
  const stack = [agentId];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (!cur) continue;
    for (const childId of childrenMap.get(cur) ?? []) {
      if (!descendants.has(childId)) {
        descendants.add(childId);
        stack.push(childId);
      }
    }
  }
  return allAgents.filter((a) => !descendants.has(a.id));
}

export interface GoalsEditorProps {
  goals: GoalItem[];
  onChange: (next: GoalItem[]) => void;
  title?: string;
}

export function GoalsEditor({ goals, onChange, title }: GoalsEditorProps) {
  const { t } = useI18n();
  const [draftTitle, setDraftTitle] = useState("");
  const [draftPriority, setDraftPriority] = useState<GoalPriority>("medium");

  const handleAdd = () => {
    const trimmed = draftTitle.trim();
    if (!trimmed) return;
    const nextGoal: GoalItem = {
      id: `goal-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      title: trimmed,
      description: "",
      status: "active",
      priority: draftPriority,
      parentGoalId: null,
    };
    onChange([...goals, nextGoal]);
    setDraftTitle("");
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--k3-text-secondary)]">
        <Target className="h-3.5 w-3.5 text-[#2CE58B]" />
        <span>{title ?? t("Active Goals", "Target Aktif")}</span>
        <span className="font-mono text-[10px] text-[var(--k3-text-tertiary)]">
          ({goals.filter((g) => g.status === "active").length})
        </span>
      </div>

      {goals.length > 0 ? (
        <div className="k3-surface divide-y divide-[var(--k3-border-subtle)] overflow-hidden">
          {goals.map((g) => (
            <div
              key={g.id}
              className="k3-row-hover flex items-center justify-between gap-2 px-2.5 py-2 text-xs"
            >
              <button
                type="button"
                onClick={() =>
                  onChange(
                    goals.map((item) =>
                      item.id === g.id
                        ? { ...item, status: item.status === "achieved" ? "active" : "achieved" }
                        : item,
                    ),
                  )
                }
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
              >
                {g.status === "achieved" ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#2CE58B]" />
                ) : (
                  <Circle className="h-3.5 w-3.5 shrink-0 text-[var(--k3-text-tertiary)]" />
                )}
                <span
                  className={`truncate ${
                    g.status === "achieved"
                      ? "line-through text-[var(--k3-text-tertiary)]"
                      : "text-[var(--k3-text-primary)]"
                  }`}
                >
                  {g.title}
                </span>
              </button>
              <div className="flex shrink-0 items-center gap-1.5">
                <span className="font-mono text-[9.5px] uppercase text-[var(--k3-text-tertiary)]">
                  {g.priority}
                </span>
                <button
                  type="button"
                  onClick={() => onChange(goals.filter((item) => item.id !== g.id))}
                  aria-label={t("Remove goal", "Hapus target")}
                  className="rounded p-0.5 text-[var(--k3-text-tertiary)] hover:bg-[#E5484D]/15 hover:text-[#E5484D]"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      <div className="flex items-center gap-1.5">
        <input
          type="text"
          value={draftTitle}
          onChange={(e) => setDraftTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              handleAdd();
            }
          }}
          placeholder={t("Add measurable goal...", "Tambah target terukur...")}
          aria-label={t("Goal title", "Judul target")}
          className="k3-input min-w-0 flex-1 px-2.5 py-1.5 text-xs"
        />
        <select
          aria-label={t("Goal priority", "Prioritas target")}
          value={draftPriority}
          onChange={(e) => setDraftPriority(e.target.value as GoalPriority)}
          className="k3-input px-2 py-1.5 text-[11px]"
        >
          <option value="low">{t("Low", "Rendah")}</option>
          <option value="medium">{t("Medium", "Sedang")}</option>
          <option value="high">{t("High", "Tinggi")}</option>
        </select>
        <button
          type="button"
          onClick={handleAdd}
          disabled={!draftTitle.trim()}
          className="k3-cta-secondary inline-flex shrink-0 items-center gap-1 px-2.5 py-1.5 text-xs disabled:opacity-40"
        >
          <Plus className="h-3.5 w-3.5" />
          {t("Add", "Tambah")}
        </button>
      </div>
    </div>
  );
}
