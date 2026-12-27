import type {
  Agent,
  AgentWait,
  RoutineFlowLink,
  RoutineImpactPreview,
  RoutineItem,
  SharedKvItem,
} from "@sapbot/contracts";
import {
  ArrowRightLeft,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Download,
  Hourglass,
  Pause,
  Pencil,
  Play,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import type React from "react";
import { useMemo, useState } from "react";
import { useI18n } from "../i18n";
import { BotAvatar } from "./BotAvatar.js";
import { ExpandablePromptEditor } from "./ExpandablePromptEditor.js";
import { K3Checkbox } from "./K3Primitives.js";
import { RoutineImpactPreviewPanel } from "./RoutineImpactPreviewPanel.js";
import { K3SegmentControl, K3StatusDot } from "./ui/HorizonPrimitives";

type PendingCalendarActivation =
  | { mode: "toggle"; routineId: string; preview: RoutineImpactPreview }
  | {
      mode: "create";
      draft: {
        agentId: string;
        name: string;
        prompt: string;
        intervalMinutes: number;
        cronExpression: string | null;
      };
      preview: RoutineImpactPreview;
    };

interface RoutineCalendarBoardProps {
  agents: Agent[];
  routines: RoutineItem[];
  routineFlows: RoutineFlowLink[];
  agentWaits: AgentWait[];
  sharedKv?: SharedKvItem[];
  onRefreshFlows: (next: RoutineFlowLink[]) => void;
  onRefreshWaits: (next: AgentWait[]) => void;
  onRefreshData: () => Promise<void>;
  onExportIcs: () => Promise<void>;
  onFlash: (msg: string) => void;
}

type CalendarMode = "day" | "week" | "month";

interface DaySlot {
  routine: RoutineItem;
  timeLabel: string;
  sortKey: number;
  failed: boolean;
}

function startOfWeekMonday(date: Date): Date {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const diff = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - diff);
  return d;
}

function isSameCalendarDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function parseCronFieldMatch(expr: string, val: number, min: number, max: number): boolean {
  const parts = expr.split(",");
  for (const part of parts) {
    const trimmed = part.trim();
    if (trimmed === "*") return true;
    if (trimmed.startsWith("*/")) {
      const step = Number.parseInt(trimmed.slice(2), 10);
      if (Number.isFinite(step) && step > 0 && (val - min) % step === 0) return true;
    } else if (trimmed.includes("-")) {
      const [loS, hiS] = trimmed.split("-");
      const lo = Number.parseInt(loS ?? "", 10);
      const hi = Number.parseInt(hiS ?? "", 10);
      if (
        Number.isFinite(lo) &&
        Number.isFinite(hi) &&
        val >= Math.max(min, lo) &&
        val <= Math.min(max, hi)
      ) {
        return true;
      }
    } else {
      const num = Number.parseInt(trimmed, 10);
      if (Number.isFinite(num) && (num === val || (max === 6 && num === 7 && val === 0))) return true;
    }
  }
  return false;
}

function computeSlotsForDay(routines: RoutineItem[], day: Date): DaySlot[] {
  const slots: DaySlot[] = [];
  const dow = day.getDay();
  const dom = day.getDate();
  const mon = day.getMonth() + 1;

  for (const r of routines) {
    const cron = r.cronExpression?.trim();
    const nextRun = r.nextRunAt ? new Date(r.nextRunAt) : null;
    let timeLabel = "";
    let sortKey = 9999;

    if (cron) {
      const fields = cron.split(/\s+/);
      if (fields.length === 5) {
        const [minF, hrF, domF, monF, dowF] = fields as [string, string, string, string, string];
        const dayMatch =
          parseCronFieldMatch(domF, dom, 1, 31) &&
          parseCronFieldMatch(monF, mon, 1, 12) &&
          parseCronFieldMatch(dowF, dow, 0, 6);
        if (!dayMatch) continue;
        const hrNum =
          hrF === "*" ? (nextRun ? nextRun.getHours() : 8) : Number.parseInt(hrF.split(",")[0] ?? "8", 10);
        const minNum = minF.startsWith("*/")
          ? 0
          : minF === "*"
            ? 0
            : Number.parseInt(minF.split(",")[0] ?? "0", 10);
        const safeHr = Number.isFinite(hrNum) ? Math.max(0, Math.min(23, hrNum)) : 8;
        const safeMin = Number.isFinite(minNum) ? Math.max(0, Math.min(59, minNum)) : 0;
        timeLabel = `${String(safeHr).padStart(2, "0")}.${String(safeMin).padStart(2, "0")}`;
        sortKey = safeHr * 60 + safeMin;
      }
    } else if (nextRun && isSameCalendarDay(nextRun, day)) {
      const hh = nextRun.getHours();
      const mm = nextRun.getMinutes();
      timeLabel = `${String(hh).padStart(2, "0")}.${String(mm).padStart(2, "0")}`;
      sortKey = hh * 60 + mm;
    } else if (r.enabled && r.intervalMinutes > 0) {
      const hh = nextRun ? nextRun.getHours() : 9;
      const mm = nextRun ? nextRun.getMinutes() : 0;
      timeLabel = `${String(hh).padStart(2, "0")}.${String(mm).padStart(2, "0")}`;
      sortKey = hh * 60 + mm;
    } else {
      continue;
    }

    if (!timeLabel) continue;
    const failed = isSameCalendarDay(day, new Date(Date.now() - 86_400_000))
      ? r.lastStatus === "error"
      : r.lastStatus === "error" && isSameCalendarDay(day, new Date());

    slots.push({ routine: r, timeLabel, sortKey, failed });
  }

  slots.sort((a, b) => a.sortKey - b.sortKey);
  return slots;
}

export function RoutineCalendarBoard({
  agents,
  routines,
  routineFlows,
  agentWaits,
  sharedKv = [],
  onRefreshFlows,
  onRefreshWaits,
  onRefreshData,
  onExportIcs,
  onFlash,
}: RoutineCalendarBoardProps): React.JSX.Element {
  const { language, t } = useI18n();
  const locale = language === "id" ? "id-ID" : "en-US";

  const [mode, setMode] = useState<CalendarMode>("week");
  const [anchorDate, setAnchorDate] = useState<Date>(() => new Date());
  const [expandedDayKeys, setExpandedDayKeys] = useState<Record<string, boolean>>({});
  const [selectedRoutineId, setSelectedRoutineId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  // Create routine form
  const [routineAgentId, setRoutineAgentId] = useState(agents[0]?.id ?? "");
  const [routineName, setRoutineName] = useState("");
  const [routineCron, setRoutineCron] = useState("45 6 * * *");
  const [routineMinutes, setRoutineMinutes] = useState(60);
  const [routineCatchUp, setRoutineCatchUp] = useState(true);
  const [routinePrompt, setRoutinePrompt] = useState("");
  const [startPaused, setStartPaused] = useState(true);
  const [pendingActivation, setPendingActivation] = useState<PendingCalendarActivation | null>(null);
  const [confirmingActivation, setConfirmingActivation] = useState(false);
  const [editingRoutineId, setEditingRoutineId] = useState<string | null>(null);
  const [editRoutineName, setEditRoutineName] = useState("");
  const [editRoutinePrompt, setEditRoutinePrompt] = useState("");
  const [editRoutineCron, setEditRoutineCron] = useState("");
  const [editRoutineMinutes, setEditRoutineMinutes] = useState(60);
  const [savingRoutineEdit, setSavingRoutineEdit] = useState(false);

  const startEditRoutine = (routine: RoutineItem) => {
    setEditingRoutineId(routine.id);
    setEditRoutineName(routine.name);
    setEditRoutinePrompt(routine.prompt);
    setEditRoutineCron(routine.cronExpression ?? "");
    setEditRoutineMinutes(routine.intervalMinutes);
  };

  const handleSaveEditRoutine = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRoutineId || !editRoutineName.trim() || !editRoutinePrompt.trim() || savingRoutineEdit) {
      return;
    }
    setSavingRoutineEdit(true);
    try {
      await window.sapbot.updateRoutine({
        id: editingRoutineId,
        name: editRoutineName.trim(),
        prompt: editRoutinePrompt.trim(),
        cronExpression: editRoutineCron.trim() || null,
        intervalMinutes: Math.max(1, Number(editRoutineMinutes) || 60),
      });
      setEditingRoutineId(null);
      await onRefreshData();
      onFlash(t("Routine updated.", "Rutinitas diperbarui."));
    } catch (err) {
      onFlash(
        err instanceof Error ? err.message : t("Failed to update routine.", "Gagal memperbarui rutinitas."),
      );
    } finally {
      setSavingRoutineEdit(false);
    }
  };

  const requestToggleRoutine = async (routine: RoutineItem) => {
    try {
      if (!routine.enabled) {
        const preview = await window.sapbot.previewRoutineImpact(routine.id);
        if (preview) {
          setPendingActivation({ mode: "toggle", routineId: routine.id, preview });
          return;
        }
      }
      await window.sapbot.toggleRoutine(routine.id, !routine.enabled);
      await onRefreshData();
    } catch (err) {
      onFlash(
        err instanceof Error ? err.message : t("Failed to update routine.", "Gagal memperbarui rutinitas."),
      );
    }
  };

  // Handoff & Wait state
  const [flowRoutineId, setFlowRoutineId] = useState(routines[0]?.id ?? "");
  const [flowToAgentId, setFlowToAgentId] = useState(agents[0]?.id ?? "");
  const [flowInstruction, setFlowInstruction] = useState(
    "Review the output from the upstream routine and continue the next action.",
  );
  const [waitAgentId, setWaitAgentId] = useState(agents[0]?.id ?? "");
  const [waitRoutineId, setWaitRoutineId] = useState("");
  const [waitRequestText, setWaitRequestText] = useState("");
  const [waitNote, setWaitNote] = useState("");
  const [confirmDeleteRoutineId, setConfirmDeleteRoutineId] = useState<string | null>(null);
  const [confirmDeleteFlowId, setConfirmDeleteFlowId] = useState<string | null>(null);

  const today = useMemo(() => new Date(), []);

  const visibleDays = useMemo(() => {
    if (mode === "day") {
      return [new Date(anchorDate.getFullYear(), anchorDate.getMonth(), anchorDate.getDate())];
    }
    if (mode === "week") {
      const mon = startOfWeekMonday(anchorDate);
      return Array.from({ length: 7 }, (_, idx) => {
        const d = new Date(mon);
        d.setDate(mon.getDate() + idx);
        return d;
      });
    }
    const first = new Date(anchorDate.getFullYear(), anchorDate.getMonth(), 1);
    const start = startOfWeekMonday(first);
    return Array.from({ length: 35 }, (_, idx) => {
      const d = new Date(start);
      d.setDate(start.getDate() + idx);
      return d;
    });
  }, [anchorDate, mode]);

  const rangeTitle = useMemo(() => {
    if (mode === "day") {
      return anchorDate.toLocaleDateString(locale, {
        weekday: "short",
        day: "numeric",
        month: "short",
        year: "numeric",
      });
    }
    if (mode === "month") {
      return anchorDate.toLocaleDateString(locale, { month: "long", year: "numeric" });
    }
    const first = visibleDays[0];
    const last = visibleDays[visibleDays.length - 1];
    if (!first || !last) return "";
    return `${first.toLocaleDateString(locale, { day: "numeric", month: "short" })} – ${last.toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" })}`;
  }, [anchorDate, locale, mode, visibleDays]);

  const shiftRange = (dir: -1 | 1) => {
    const next = new Date(anchorDate);
    if (mode === "day") next.setDate(next.getDate() + dir);
    else if (mode === "week") next.setDate(next.getDate() + dir * 7);
    else next.setMonth(next.getMonth() + dir);
    setAnchorDate(next);
  };

  const uniqueRoutines = useMemo(() => {
    const seen = new Map<string, RoutineItem>();
    for (const item of routines) {
      if (!seen.has(item.id)) seen.set(item.id, item);
    }
    return [...seen.values()];
  }, [routines]);

  const upcomingRoutines = useMemo(() => {
    return [...uniqueRoutines]
      .filter((r) => r.enabled)
      .sort((a, b) => {
        const ta = a.nextRunAt ? new Date(a.nextRunAt).getTime() : Number.MAX_SAFE_INTEGER;
        const tb = b.nextRunAt ? new Date(b.nextRunAt).getTime() : Number.MAX_SAFE_INTEGER;
        return ta - tb;
      })
      .slice(0, 8);
  }, [uniqueRoutines]);

  const selectedRoutine = useMemo(
    () => uniqueRoutines.find((r) => r.id === selectedRoutineId) ?? null,
    [uniqueRoutines, selectedRoutineId],
  );

  return (
    <div className="space-y-4">
      {/* Main Split: 7-Day / Day / Month Calendar + Right Upcoming Runs */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <div className="k3-pane flex flex-col gap-3 p-4 xl:col-span-9">
          {/* Calendar Toolbar Header */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--k3-border-subtle)] pb-3">
            <div className="flex items-center gap-2.5">
              <div className="k3-surface flex items-center p-0.5">
                <button
                  type="button"
                  onClick={() => shiftRange(-1)}
                  aria-label={t("Previous range", "Rentang sebelumnya")}
                  className="rounded-[7px] p-1.5 text-[var(--k3-text-secondary)] hover:bg-[var(--k3-bg-hover)] hover:text-[var(--k3-text-primary)]"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setAnchorDate(new Date())}
                  className="rounded-[7px] px-2.5 py-1 text-xs font-medium text-[var(--k3-text-primary)] hover:bg-[var(--k3-bg-hover)]"
                >
                  {t("Today", "Hari Ini")}
                </button>
                <button
                  type="button"
                  onClick={() => shiftRange(1)}
                  aria-label={t("Next range", "Rentang berikutnya")}
                  className="rounded-[7px] p-1.5 text-[var(--k3-text-secondary)] hover:bg-[var(--k3-bg-hover)] hover:text-[var(--k3-text-primary)]"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
              <h2 className="text-sm font-semibold text-[var(--k3-text-primary)]">{rangeTitle}</h2>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <K3SegmentControl
                value={mode}
                onChange={setMode}
                options={[
                  { id: "day", label: t("Day", "Hari") },
                  { id: "week", label: t("Week", "Minggu") },
                  { id: "month", label: t("Month", "Bulan") },
                ]}
              />
              <button
                type="button"
                onClick={() => setCreateOpen((v) => !v)}
                className="k3-cta-primary inline-flex items-center gap-1 px-3 py-1.5 text-xs transition"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{t("New Routine", "Rutinitas Baru")}</span>
              </button>
              <button
                type="button"
                onClick={() => void onExportIcs()}
                title={t("Export .ics Calendar", "Ekspor Kalender .ics")}
                className="k3-cta-secondary inline-flex items-center gap-1 px-2.5 py-1.5 text-xs"
              >
                <Download className="h-3.5 w-3.5" />
                <span>.ics</span>
              </button>
            </div>
          </div>

          {/* Inline Create Routine Drawer */}
          {createOpen ? (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!routineAgentId || !routineName.trim() || !routinePrompt.trim()) {
                  onFlash(
                    t(
                      "Select an agent and enter a routine name and prompt.",
                      "Pilih agen lalu isi nama dan prompt rutinitas.",
                    ),
                  );
                  return;
                }
                const draft = {
                  agentId: routineAgentId,
                  name: routineName.trim(),
                  prompt: routinePrompt.trim(),
                  intervalMinutes: Math.max(1, Number(routineMinutes) || 60),
                  cronExpression: routineCron.trim() || null,
                  catchUpMissed: routineCatchUp,
                };
                try {
                  if (!startPaused) {
                    const preview = await window.sapbot.previewRoutineImpactDraft(draft);
                    setPendingActivation({ mode: "create", draft, preview });
                    return;
                  }
                  await window.sapbot.createRoutine({
                    ...draft,
                    enabled: false,
                  });
                  setRoutineName("");
                  setRoutinePrompt("");
                  setCreateOpen(false);
                  await onRefreshData();
                  onFlash(
                    t(
                      "Routine staged inactive for impact review.",
                      "Rutinitas dibuat nonaktif untuk tinjauan dampak.",
                    ),
                  );
                } catch (err) {
                  onFlash(
                    err instanceof Error
                      ? err.message
                      : t("Failed to schedule routine.", "Gagal menjadwalkan rutinitas."),
                  );
                }
              }}
              className="k3-surface space-y-2.5 p-3.5"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[var(--k3-text-primary)]">
                  {t("Schedule New Cron / Interval Routine", "Jadwalkan Rutinitas Cron / Interval Baru")}
                </span>
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  aria-label={t("Close new routine form", "Tutup formulir rutinitas baru")}
                  className="rounded p-1 text-[var(--k3-text-secondary)] hover:text-[var(--k3-text-primary)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
                <select
                  value={routineAgentId}
                  onChange={(e) => setRoutineAgentId(e.target.value)}
                  aria-label={t("Agent for routine", "Agen untuk rutinitas")}
                  className="k3-input px-2.5 py-1.5 text-xs"
                >
                  {agents.map((a) => (
                    <option key={a.id} value={a.id}>
                      {t("Agent:", "Agen:")} {a.name}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={routineName}
                  onChange={(e) => setRoutineName(e.target.value)}
                  aria-label={t("Routine name", "Nama rutinitas")}
                  placeholder={t("Routine Name (e.g. Morning Radar)", "Nama Rutinitas (mis. Radar Pagi)")}
                  className="k3-input px-2.5 py-1.5 text-xs"
                />
                <input
                  type="text"
                  value={routineCron}
                  onChange={(e) => setRoutineCron(e.target.value)}
                  aria-label={t("Cron expression", "Ekspresi cron")}
                  placeholder="45 6 * * *"
                  className="k3-input px-2.5 py-1.5 font-mono text-xs"
                />
              </div>
              <div className="flex flex-wrap gap-2 sm:flex-nowrap">
                <input
                  type="text"
                  value={routinePrompt}
                  onChange={(e) => setRoutinePrompt(e.target.value)}
                  aria-label={t("Routine prompt instructions", "Instruksi prompt rutinitas")}
                  placeholder={t("Prompt instructions when triggered...", "Instruksi prompt saat terpicu...")}
                  className="k3-input min-w-0 flex-1 px-2.5 py-1.5 text-xs"
                />
                <button type="submit" className="k3-cta-primary shrink-0 px-3.5 py-1.5 text-xs transition">
                  {t("Save", "Simpan")}
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-1.5 text-[11px] text-[var(--k3-text-secondary)]">
                  <span>{t("Interval (min)", "Interval (menit)")}</span>
                  <input
                    type="number"
                    min={1}
                    max={43200}
                    value={routineMinutes}
                    onChange={(e) => setRoutineMinutes(Math.max(1, Number(e.target.value) || 60))}
                    aria-label={t("Interval in minutes", "Interval dalam menit")}
                    className="k3-input w-20 rounded-lg px-2 py-1 text-right font-mono text-xs"
                  />
                </label>
                <K3Checkbox
                  checked={routineCatchUp}
                  onChange={setRoutineCatchUp}
                  label={t(
                    "Catch up missed runs once after sleep/downtime",
                    "Susul eksekusi terlewat setelah tidur/offline",
                  )}
                  className="text-[11px] text-[var(--k3-text-secondary)]"
                />
                <K3Checkbox
                  checked={startPaused}
                  onChange={setStartPaused}
                  label={t(
                    "Create staged inactive until impact preview is approved",
                    "Buat nonaktif bertahap hingga pratinjau dampak disetujui",
                  )}
                  className="text-[11px] text-[var(--k3-text-secondary)]"
                />
              </div>
            </form>
          ) : null}

          {pendingActivation ? (
            <RoutineImpactPreviewPanel
              preview={pendingActivation.preview}
              confirming={confirmingActivation}
              onCancel={() => setPendingActivation(null)}
              onConfirm={async () => {
                setConfirmingActivation(true);
                try {
                  if (pendingActivation.mode === "toggle") {
                    await window.sapbot.toggleRoutine(pendingActivation.routineId, true);
                    onFlash(
                      t("Routine activated after impact review.", "Rutinitas diaktifkan setelah tinjauan."),
                    );
                  } else {
                    await window.sapbot.createRoutine({
                      ...pendingActivation.draft,
                      enabled: true,
                    });
                    setRoutineName("");
                    setRoutinePrompt("");
                    setCreateOpen(false);
                    onFlash(
                      t(
                        "Routine created and activated after impact review.",
                        "Rutinitas dibuat & diaktifkan.",
                      ),
                    );
                  }
                  setPendingActivation(null);
                  await onRefreshData();
                } catch (err) {
                  onFlash(
                    err instanceof Error
                      ? err.message
                      : t("Failed to activate routine.", "Gagal mengaktifkan rutinitas."),
                  );
                } finally {
                  setConfirmingActivation(false);
                }
              }}
            />
          ) : null}

          {/* 7-Day Week Grid / Month Grid / Day Timeline */}
          {mode === "week" ? (
            <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-7">
              {visibleDays.map((day) => {
                const isToday = isSameCalendarDay(day, today);
                const key = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
                const slots = computeSlotsForDay(uniqueRoutines, day);
                const expanded = Boolean(expandedDayKeys[key]);
                const shown = expanded ? slots : slots.slice(0, 4);
                const remaining = slots.length - shown.length;

                return (
                  <div
                    key={key}
                    className={`flex min-h-[340px] flex-col gap-2 rounded-[10px] border p-2 transition ${
                      isToday
                        ? "border-[#5E6AD2]/60 bg-[#5E6AD2]/[0.07]"
                        : "border-[var(--k3-border-subtle)] bg-[var(--k3-bg-surface)]"
                    }`}
                  >
                    <div className="flex items-center gap-1.5 px-1 py-0.5 text-xs">
                      <span
                        className={
                          isToday
                            ? "font-medium text-[var(--k3-text-primary)]"
                            : "text-[var(--k3-text-secondary)]"
                        }
                      >
                        {day.toLocaleDateString(locale, { weekday: "short" })}
                      </span>
                      <span className="font-mono font-semibold text-[var(--k3-text-primary)]">
                        {day.getDate()}
                      </span>
                    </div>

                    <div className="flex-1 space-y-1.5">
                      {shown.map((slot, idx) => {
                        const agent = agents.find((a) => a.id === slot.routine.agentId);
                        const isSel = selectedRoutineId === slot.routine.id;
                        return (
                          <button
                            key={`${slot.routine.id}-${idx}`}
                            type="button"
                            onClick={() =>
                              setSelectedRoutineId((prev) =>
                                prev === slot.routine.id ? null : slot.routine.id,
                              )
                            }
                            className={`w-full rounded-[8px] border p-2 text-left transition ${
                              slot.failed
                                ? "border-[#E5484D]/40 bg-[#E5484D]/10 text-[var(--k3-text-primary)]"
                                : isSel
                                  ? "border-[#5E6AD2] bg-[#5E6AD2]/15 text-[var(--k3-text-primary)]"
                                  : "border-[var(--k3-border-subtle)] bg-[var(--k3-bg-pane)] hover:border-[var(--k3-border-strong)]"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="inline-flex items-center gap-1 font-mono text-[10px] text-[var(--k3-text-secondary)]">
                                <K3StatusDot
                                  tone={slot.failed ? "danger" : slot.routine.enabled ? "healthy" : "muted"}
                                />
                                {slot.timeLabel}
                              </span>
                              {agent ? (
                                <BotAvatar
                                  accent={agent.accent}
                                  shape={agent.avatarShape}
                                  color={agent.chatColor}
                                  size={15}
                                />
                              ) : null}
                            </div>
                            <div className="mt-1 line-clamp-2 text-[11px] font-medium leading-snug text-[var(--k3-text-primary)]">
                              {slot.routine.name}
                            </div>
                          </button>
                        );
                      })}
                      {slots.length === 0 ? (
                        <div className="px-1 py-4 text-[10px] text-[var(--k3-text-tertiary)]">
                          {t("No runs", "Kosong")}
                        </div>
                      ) : null}
                    </div>

                    {remaining > 0 || expanded ? (
                      <button
                        type="button"
                        onClick={() => setExpandedDayKeys((prev) => ({ ...prev, [key]: !expanded }))}
                        className="px-1 text-left text-[11px] font-semibold text-[var(--k3-text-secondary)] hover:text-[var(--k3-text-primary)] hover:underline"
                      >
                        {expanded
                          ? t("Show less", "Ringkas")
                          : t(`+${remaining} more`, `+${remaining} lainnya`)}
                      </button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : mode === "month" ? (
            <div className="space-y-1.5">
              <div className="grid grid-cols-7 gap-1.5 px-1 text-center font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--k3-text-tertiary)]">
                {[
                  t("Mon", "Sen"),
                  t("Tue", "Sel"),
                  t("Wed", "Rab"),
                  t("Thu", "Kam"),
                  t("Fri", "Jum"),
                  t("Sat", "Sab"),
                  t("Sun", "Min"),
                ].map((wd) => (
                  <span key={wd}>{wd}</span>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-1.5">
                {visibleDays.map((day) => {
                  const isToday = isSameCalendarDay(day, today);
                  const inMonth = day.getMonth() === anchorDate.getMonth();
                  const slots = computeSlotsForDay(uniqueRoutines, day);
                  const key = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        setAnchorDate(day);
                        setMode("day");
                      }}
                      className={`min-h-[78px] rounded-[10px] border p-2 text-left transition ${
                        isToday
                          ? "border-[#5E6AD2]/60 bg-[#5E6AD2]/10"
                          : "border-[var(--k3-border-subtle)] bg-[var(--k3-bg-surface)] hover:border-[var(--k3-border-strong)]"
                      } ${inMonth ? "" : "border-dashed"}`}
                    >
                      <div
                        className={`font-mono text-[11px] font-semibold ${
                          inMonth || isToday
                            ? "text-[var(--k3-text-primary)]"
                            : "text-[var(--k3-text-tertiary)]"
                        }`}
                      >
                        {day.getDate()}
                      </div>
                      <div className="mt-1 space-y-0.5">
                        {slots.slice(0, 2).map((s) => (
                          <div
                            key={s.routine.id}
                            className="truncate font-mono text-[9.5px] text-[var(--k3-text-secondary)]"
                          >
                            • {s.timeLabel} {s.routine.name}
                          </div>
                        ))}
                        {slots.length > 2 ? (
                          <div className="text-[9.5px] font-semibold text-[var(--k3-text-primary)]">
                            +{slots.length - 2}
                          </div>
                        ) : null}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            (() => {
              const daySlots = computeSlotsForDay(uniqueRoutines, anchorDate);
              if (daySlots.length === 0) {
                return (
                  <div className="k3-surface flex flex-col items-center justify-center gap-2 px-4 py-10 text-center text-xs text-[var(--k3-text-tertiary)]">
                    <CalendarClock className="h-7 w-7 opacity-60" />
                    <span>
                      {t(
                        "No routines scheduled for this day.",
                        "Belum ada rutinitas terjadwal pada hari ini.",
                      )}
                    </span>
                  </div>
                );
              }
              return (
                <div className="k3-surface divide-y divide-[var(--k3-border-subtle)] overflow-hidden">
                  {daySlots.map((slot) => {
                    const agent = agents.find((a) => a.id === slot.routine.agentId);
                    return (
                      <div
                        key={slot.routine.id}
                        className="k3-row-hover flex items-center justify-between gap-3 px-3.5 py-3 text-xs"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <span className="rounded-[7px] border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-pane)] px-2 py-1 font-mono text-xs font-semibold text-[var(--k3-text-primary)]">
                            {slot.timeLabel}
                          </span>
                          {agent ? (
                            <BotAvatar
                              accent={agent.accent}
                              shape={agent.avatarShape}
                              color={agent.chatColor}
                              size={24}
                            />
                          ) : null}
                          <div className="min-w-0">
                            <div className="truncate font-semibold text-[var(--k3-text-primary)]">
                              {slot.routine.name}
                            </div>
                            <div className="truncate text-[11px] text-[var(--k3-text-secondary)]">
                              {slot.routine.prompt}
                            </div>
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void requestToggleRoutine(slot.routine)}
                            className="k3-cta-secondary px-2 py-1 text-[11px]"
                          >
                            {slot.routine.enabled ? t("Pause", "Jeda") : t("Resume", "Lanjut")}
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await window.sapbot.runRoutineNow(slot.routine.id);
                                await onRefreshData();
                                onFlash(
                                  t(`Triggered ${slot.routine.name}`, `Menjalankan ${slot.routine.name}`),
                                );
                              } catch (err) {
                                onFlash(
                                  err instanceof Error
                                    ? err.message
                                    : t("Failed to run routine.", "Gagal menjalankan rutinitas."),
                                );
                              }
                            }}
                            className="k3-cta-primary inline-flex items-center gap-1 px-2.5 py-1 text-[11px] transition"
                          >
                            <Play className="h-3 w-3" />
                            {t("Run", "Jalankan")}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })()
          )}

          {/* Selected Slot Quick Action Strip */}
          {selectedRoutine
            ? (() => {
                const routineNotes = sharedKv.filter(
                  (kv) =>
                    kv.namespace === `routine:${selectedRoutine.id}` ||
                    kv.namespace === `routine_agent:${selectedRoutine.agentId}`,
                );
                return (
                  <div className="k3-surface space-y-2 border-[var(--k3-border-strong)] px-3.5 py-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="font-semibold text-[var(--k3-text-primary)]">
                          {selectedRoutine.name}
                        </div>
                        <div className="truncate text-[11px] text-[var(--k3-text-secondary)]">
                          <code className="text-[var(--k3-text-primary)]">
                            {selectedRoutine.cronExpression || `${selectedRoutine.intervalMinutes}m`}
                          </code>{" "}
                          · {selectedRoutine.prompt}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void requestToggleRoutine(selectedRoutine)}
                          className="k3-cta-secondary inline-flex items-center gap-1 px-2.5 py-1 text-[11px]"
                        >
                          {selectedRoutine.enabled ? (
                            <Pause className="h-3 w-3" />
                          ) : (
                            <Play className="h-3 w-3" />
                          )}
                          {selectedRoutine.enabled ? t("Pause", "Jeda") : t("Resume", "Lanjutkan")}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await window.sapbot.runRoutineNow(selectedRoutine.id);
                              await onRefreshData();
                              onFlash(
                                t(`Triggered ${selectedRoutine.name}`, `Menjalankan ${selectedRoutine.name}`),
                              );
                            } catch (err) {
                              onFlash(
                                err instanceof Error
                                  ? err.message
                                  : t("Failed to run routine.", "Gagal menjalankan rutinitas."),
                              );
                            }
                          }}
                          className="k3-cta-primary inline-flex items-center gap-1 px-2.5 py-1 text-[11px] transition"
                        >
                          <Play className="h-3 w-3" />
                          {t("Run Now", "Jalankan Sekarang")}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            editingRoutineId === selectedRoutine.id
                              ? setEditingRoutineId(null)
                              : startEditRoutine(selectedRoutine)
                          }
                          className="k3-cta-secondary inline-flex items-center gap-1 px-2.5 py-1 text-[11px]"
                        >
                          <Pencil className="h-3 w-3" />
                          {t("Edit", "Ubah")}
                        </button>
                        {confirmDeleteRoutineId === selectedRoutine.id ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await window.sapbot.deleteRoutine(selectedRoutine.id);
                                  setConfirmDeleteRoutineId(null);
                                  setSelectedRoutineId(null);
                                  await onRefreshData();
                                  onFlash(t("Routine deleted.", "Rutinitas dihapus."));
                                } catch (err) {
                                  onFlash(
                                    err instanceof Error
                                      ? err.message
                                      : t("Failed to delete routine.", "Gagal menghapus rutinitas."),
                                  );
                                }
                              }}
                              className="k3-cta-danger px-2 py-1 text-[11px]"
                            >
                              {t("Confirm", "Hapus")}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteRoutineId(null)}
                              className="k3-cta-secondary px-2 py-1 text-[11px]"
                            >
                              {t("Cancel", "Batal")}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteRoutineId(selectedRoutine.id)}
                            aria-label={t("Delete routine", "Hapus rutinitas")}
                            className="rounded-[7px] p-1.5 text-[#E5484D] hover:bg-[#E5484D]/15"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                    {editingRoutineId === selectedRoutine.id && (
                      <form
                        onSubmit={handleSaveEditRoutine}
                        className="space-y-2 border-t border-[var(--k3-border-subtle)] pt-2.5"
                      >
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                          <input
                            value={editRoutineName}
                            onChange={(e) => setEditRoutineName(e.target.value)}
                            aria-label={t("Routine title", "Judul rutinitas")}
                            className="k3-input px-2.5 py-1 text-xs"
                          />
                          <input
                            value={editRoutineCron}
                            onChange={(e) => setEditRoutineCron(e.target.value)}
                            aria-label={t("Cron expression", "Ekspresi cron")}
                            placeholder="Cron (*/15 * * * *)"
                            className="k3-input px-2.5 py-1 font-mono text-xs"
                          />
                          <input
                            type="number"
                            min={1}
                            value={editRoutineMinutes}
                            onChange={(e) => setEditRoutineMinutes(Math.max(1, Number(e.target.value) || 60))}
                            aria-label={t("Interval minutes", "Interval menit")}
                            className="k3-input px-2.5 py-1 text-xs"
                          />
                        </div>
                        <ExpandablePromptEditor
                          ariaLabel={t("Routine prompt", "Prompt rutinitas")}
                          label={t("Routine Prompt", "Prompt Rutinitas")}
                          modalTitle={t(
                            `Edit Routine · ${editRoutineName || "Routine"}`,
                            `Ubah Rutinitas · ${editRoutineName || "Rutinitas"}`,
                          )}
                          rows={4}
                          value={editRoutinePrompt}
                          onChange={setEditRoutinePrompt}
                        />
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingRoutineId(null)}
                            className="k3-cta-secondary px-2.5 py-1 text-[11px]"
                          >
                            {t("Cancel", "Batal")}
                          </button>
                          <button
                            type="submit"
                            disabled={
                              savingRoutineEdit || !editRoutineName.trim() || !editRoutinePrompt.trim()
                            }
                            className="k3-cta-primary px-3 py-1 text-[11px] disabled:opacity-50"
                          >
                            {savingRoutineEdit ? t("Saving...", "Menyimpan...") : t("Save Changes", "Simpan")}
                          </button>
                        </div>
                      </form>
                    )}
                    {routineNotes.length > 0 && (
                      <div className="space-y-1 border-t border-[var(--k3-border-subtle)] pt-2">
                        <div className="k3-eyebrow">{t("Routine Notepad", "Catatan Rutinitas")}</div>
                        <div className="flex flex-wrap gap-1.5">
                          {routineNotes.slice(0, 8).map((kv) => (
                            <div
                              key={`${kv.namespace}:${kv.key}`}
                              className="rounded-[7px] border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-pane)] px-2 py-1 text-[11px]"
                            >
                              <span className="font-mono text-[#2CE58B]">{kv.key}:</span>{" "}
                              <span className="text-[var(--k3-text-secondary)]">{kv.value}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()
            : null}
        </div>

        {/* Right Column: Upcoming Runs (Jadwal Mendatang) + Multi-Agent Team Strips */}
        <div className="k3-pane flex flex-col gap-3 p-4 xl:col-span-3">
          <div className="flex items-center justify-between border-b border-[var(--k3-border-subtle)] pb-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--k3-text-primary)]">
              <CalendarClock className="h-4 w-4 text-[var(--k3-text-secondary)]" />
              <span>{t("Upcoming runs", "Jadwal Mendatang")}</span>
            </div>
            <span className="font-mono text-[10px] text-[var(--k3-text-tertiary)]">
              {upcomingRoutines.length}
            </span>
          </div>

          <div className="k3-surface divide-y divide-[var(--k3-border-subtle)] overflow-hidden">
            {upcomingRoutines.map((r) => {
              const primaryAgent = agents.find((a) => a.id === r.agentId);
              const linkedAgents = routineFlows
                .filter((f) => f.routineId === r.id)
                .map((f) => agents.find((a) => a.id === f.toAgentId))
                .filter((a): a is Agent => Boolean(a));
              const stripAgents = [
                ...(primaryAgent ? [primaryAgent] : []),
                ...linkedAgents.filter((la) => la.id !== primaryAgent?.id),
              ];
              const nextStr = r.nextRunAt
                ? new Date(r.nextRunAt).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })
                : r.cronExpression || `${r.intervalMinutes}m`;

              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setSelectedRoutineId(r.id)}
                  className="k3-row-hover flex w-full flex-col gap-2 px-3 py-2.5 text-left"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <K3StatusDot tone={r.enabled ? "healthy" : "muted"} />
                        <span className="truncate text-xs font-semibold text-[var(--k3-text-primary)]">
                          {r.name}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate font-mono text-[10.5px] text-[var(--k3-text-secondary)]">
                        {nextStr} ·{" "}
                        {r.cronExpression || t(`Every ${r.intervalMinutes}m`, `Tiap ${r.intervalMinutes}m`)}
                      </div>
                    </div>
                    {stripAgents.length === 1 && stripAgents[0] ? (
                      <BotAvatar
                        accent={stripAgents[0].accent}
                        shape={stripAgents[0].avatarShape}
                        color={stripAgents[0].chatColor}
                        size={20}
                      />
                    ) : null}
                  </div>

                  {stripAgents.length > 1 ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {stripAgents.slice(0, 6).map((ag) => (
                        <BotAvatar
                          key={ag.id}
                          accent={ag.accent}
                          shape={ag.avatarShape}
                          color={ag.chatColor}
                          size={18}
                        />
                      ))}
                    </div>
                  ) : null}
                </button>
              );
            })}
            {upcomingRoutines.length === 0 ? (
              <div className="px-3 py-6 text-center text-xs text-[var(--k3-text-tertiary)]">
                {t("No active scheduled routines.", "Belum ada rutinitas aktif.")}
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {/* Bottom Preserved Controls: Routine Flow Handoffs & Agent Waits */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="k3-pane space-y-3 p-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--k3-text-primary)]">
            <ArrowRightLeft className="h-4 w-4 text-[var(--k3-text-secondary)]" />
            <span>{t("Routine Flow Handoff Links", "Tautan Estafet Alur Rutinitas")}</span>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <select
              value={flowRoutineId || (routines[0]?.id ?? "")}
              onChange={(e) => setFlowRoutineId(e.target.value)}
              aria-label={t("Source routine for handoff", "Rutinitas sumber untuk estafet")}
              className="k3-input px-2.5 py-1.5 text-xs"
            >
              <option value="">{t("-- Source Routine --", "-- Rutinitas Sumber --")}</option>
              {routines.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
            <select
              value={flowToAgentId}
              onChange={(e) => setFlowToAgentId(e.target.value)}
              aria-label={t("Target agent for handoff", "Agen target estafet")}
              className="k3-input px-2.5 py-1.5 text-xs"
            >
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {t("To:", "Ke:")} {a.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-wrap gap-2 sm:flex-nowrap">
            <input
              type="text"
              value={flowInstruction}
              onChange={(e) => setFlowInstruction(e.target.value)}
              aria-label={t("Follow-up handoff instruction", "Instruksi tindak lanjut estafet")}
              placeholder={t("Follow-up handoff instruction...", "Instruksi tindak lanjut estafet...")}
              className="k3-input min-w-0 flex-1 px-2.5 py-1.5 text-xs"
            />
            <button
              type="button"
              onClick={async () => {
                const src = flowRoutineId || routines[0]?.id;
                const srcRoutine = routines.find((r) => r.id === src);
                if (!src || !srcRoutine || !flowToAgentId) return;
                try {
                  await window.sapbot.createRoutineFlowLink({
                    routineId: src,
                    fromAgentId: srcRoutine.agentId,
                    toAgentId: flowToAgentId,
                    instruction: flowInstruction.trim() || "Continue from upstream routine.",
                  });
                  onRefreshFlows(await window.sapbot.listRoutineFlowLinks());
                  onFlash(t("Handoff link saved!", "Tautan estafet disimpan!"));
                } catch (err) {
                  onFlash(
                    err instanceof Error
                      ? err.message
                      : t("Failed to save handoff link.", "Gagal menyimpan tautan estafet."),
                  );
                }
              }}
              className="k3-cta-primary shrink-0 px-3 py-1.5 text-xs transition"
            >
              {t("Add Link", "Tambah")}
            </button>
          </div>
          <div className="k3-surface max-h-36 divide-y divide-[var(--k3-border-subtle)] overflow-y-auto">
            {routineFlows.map((link) => {
              const r = routines.find((x) => x.id === link.routineId);
              const toAg = agents.find((a) => a.id === link.toAgentId);
              return (
                <div
                  key={link.id}
                  className="k3-row-hover flex items-center justify-between gap-2 px-3 py-2 text-xs"
                >
                  <div className="min-w-0 flex-1 truncate text-[var(--k3-text-secondary)]">
                    <span className="font-semibold text-[var(--k3-text-primary)]">
                      {r?.name ?? link.routineId}
                    </span>{" "}
                    <span className="text-[var(--k3-text-primary)]">→ @{toAg?.name ?? link.toAgentId}</span>
                  </div>
                  {confirmDeleteFlowId === link.id ? (
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await window.sapbot.deleteRoutineFlowLink(link.id);
                            setConfirmDeleteFlowId(null);
                            onRefreshFlows(await window.sapbot.listRoutineFlowLinks());
                            onFlash(t("Handoff link deleted.", "Tautan estafet dihapus."));
                          } catch (err) {
                            onFlash(
                              err instanceof Error
                                ? err.message
                                : t("Failed to delete handoff link.", "Gagal menghapus tautan estafet."),
                            );
                          }
                        }}
                        className="k3-cta-danger px-1.5 py-0.5 text-[10px]"
                      >
                        {t("Confirm", "Hapus")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteFlowId(null)}
                        className="k3-cta-secondary px-1.5 py-0.5 text-[10px]"
                      >
                        {t("Cancel", "Batal")}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteFlowId(link.id)}
                      aria-label={t("Delete handoff link", "Hapus tautan estafet")}
                      className="rounded p-1 text-[#E5484D] hover:bg-[#E5484D]/15"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <div className="k3-pane space-y-3 p-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--k3-text-primary)]">
            <Hourglass className="h-4 w-4 text-[#FF9829]" />
            <span>{t("Agent Waits & Async Resume Queue", "Antrean Tunggu Agen & Lanjut Otomatis")}</span>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <select
              value={waitAgentId}
              onChange={(e) => setWaitAgentId(e.target.value)}
              aria-label={t("Waiting agent", "Agen yang menunggu")}
              className="k3-input px-2.5 py-1.5 text-xs"
            >
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
            <select
              value={waitRoutineId}
              onChange={(e) => setWaitRoutineId(e.target.value)}
              aria-label={t("Optional routine attached to wait", "Rutinitas opsional untuk kondisi tunggu")}
              className="k3-input px-2.5 py-1.5 text-xs"
            >
              <option value="">{t("(Manual external trigger)", "(Pemicu eksternal manual)")}</option>
              {routines.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-wrap gap-2 sm:flex-nowrap">
            <input
              type="text"
              value={waitRequestText}
              onChange={(e) => setWaitRequestText(e.target.value)}
              aria-label={t("Request or resume condition", "Permintaan atau kondisi lanjut")}
              placeholder={t("Request / resume condition...", "Permintaan / kondisi lanjut...")}
              className="k3-input min-w-0 flex-1 px-2.5 py-1.5 text-xs"
            />
            <input
              type="text"
              value={waitNote}
              onChange={(e) => setWaitNote(e.target.value)}
              aria-label={t("Wait note", "Catatan penantian")}
              placeholder={t("Note", "Catatan")}
              className="k3-input w-28 px-2.5 py-1.5 text-xs"
            />
            <button
              type="button"
              onClick={async () => {
                if (!waitAgentId || !waitRequestText.trim()) return;
                try {
                  await window.sapbot.createAgentWait({
                    agentId: waitAgentId,
                    routineId: waitRoutineId || undefined,
                    requestText: waitRequestText.trim(),
                    note: waitNote.trim(),
                  });
                  setWaitRequestText("");
                  setWaitNote("");
                  onRefreshWaits(await window.sapbot.listAgentWaits());
                  onFlash(t("Wait registered!", "Penantian didaftarkan!"));
                } catch (err) {
                  onFlash(
                    err instanceof Error
                      ? err.message
                      : t("Failed to register wait.", "Gagal mendaftarkan penantian."),
                  );
                }
              }}
              className="k3-cta-primary shrink-0 px-3 py-1.5 text-xs transition"
            >
              {t("Queue", "Antre")}
            </button>
          </div>
          <div className="k3-surface max-h-36 divide-y divide-[var(--k3-border-subtle)] overflow-y-auto">
            {agentWaits.map((w) => {
              const ag = agents.find((a) => a.id === w.agentId);
              return (
                <div
                  key={w.id}
                  className="k3-row-hover flex items-center justify-between gap-2 px-3 py-2 text-xs"
                >
                  <div className="min-w-0 flex-1 truncate text-[var(--k3-text-secondary)]">
                    <span className="font-semibold text-[var(--k3-text-primary)]">
                      {ag?.name ?? w.agentId}
                    </span>{" "}
                    · {w.requestText}
                  </div>
                  {w.status === "open" ? (
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await window.sapbot.closeAgentWait(w.id, "closed");
                          onRefreshWaits(await window.sapbot.listAgentWaits());
                        } catch (err) {
                          onFlash(
                            err instanceof Error
                              ? err.message
                              : t("Failed to close wait.", "Gagal menutup penantian."),
                          );
                        }
                      }}
                      className="k3-cta-secondary px-2 py-0.5 text-[10px]"
                    >
                      {t("Close", "Tutup")}
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
