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
import { RoutineImpactPreviewPanel } from "./RoutineImpactPreviewPanel.js";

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
        <div className="sapbot-matte-card flex flex-col gap-3 rounded-2xl border p-4 xl:col-span-9">
          {/* Calendar Toolbar Header */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="sapbot-matte-inset flex items-center rounded-xl border p-0.5">
                <button
                  type="button"
                  onClick={() => shiftRange(-1)}
                  aria-label={t("Previous range", "Rentang sebelumnya")}
                  className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setAnchorDate(new Date())}
                  className="rounded-lg px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-800"
                >
                  {t("Today", "Hari Ini")}
                </button>
                <button
                  type="button"
                  onClick={() => shiftRange(1)}
                  aria-label={t("Next range", "Rentang berikutnya")}
                  className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
              <h2 className="text-sm font-bold text-slate-100">{rangeTitle}</h2>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="sapbot-matte-inset flex items-center rounded-xl border p-0.5 text-xs">
                {(
                  [
                    { id: "day", label: t("Day", "Hari") },
                    { id: "week", label: t("Week", "Minggu") },
                    { id: "month", label: t("Month", "Bulan") },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setMode(item.id)}
                    className={`rounded-lg px-2.5 py-1 font-medium transition ${
                      mode === item.id
                        ? "sapbot-active-chip font-semibold"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setCreateOpen((v) => !v)}
                className="sapbot-linear-cta inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold transition"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{t("New Routine", "Rutinitas Baru")}</span>
              </button>
              <button
                type="button"
                onClick={() => void onExportIcs()}
                title={t("Export .ics Calendar", "Ekspor Kalender .ics")}
                className="sapbot-matte-pill inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs text-slate-300 hover:border-zinc-500"
              >
                <Download className="h-3.5 w-3.5" />
                <span>.ics</span>
              </button>
            </div>
          </div>

          {/* Inline Create Routine Drawer */}
          {createOpen ? (
            <div className="sapbot-matte-inset space-y-2.5 rounded-xl border p-3.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-200">
                  {t("Schedule New Cron / Interval Routine", "Jadwalkan Rutinitas Cron / Interval Baru")}
                </span>
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  aria-label={t("Close new routine form", "Tutup formulir rutinitas baru")}
                  className="rounded p-1 text-slate-400 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
                <select
                  value={routineAgentId}
                  onChange={(e) => setRoutineAgentId(e.target.value)}
                  aria-label={t("Agent for routine", "Agen untuk rutinitas")}
                  className="sapbot-matte-card rounded-lg border px-2.5 py-1.5 text-xs text-slate-100"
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
                  className="sapbot-matte-card rounded-lg border px-2.5 py-1.5 text-xs text-slate-100"
                />
                <input
                  type="text"
                  value={routineCron}
                  onChange={(e) => setRoutineCron(e.target.value)}
                  aria-label={t("Cron expression", "Ekspresi cron")}
                  placeholder="45 6 * * *"
                  className="sapbot-matte-card rounded-lg border px-2.5 py-1.5 font-mono text-xs text-slate-200"
                />
              </div>
              <div className="flex flex-wrap gap-2 sm:flex-nowrap">
                <input
                  type="text"
                  value={routinePrompt}
                  onChange={(e) => setRoutinePrompt(e.target.value)}
                  aria-label={t("Routine prompt instructions", "Instruksi prompt rutinitas")}
                  placeholder={t("Prompt instructions when triggered...", "Instruksi prompt saat terpicu...")}
                  className="sapbot-matte-card min-w-0 flex-1 rounded-lg border px-2.5 py-1.5 text-xs text-slate-100"
                />
                <button
                  type="button"
                  onClick={async () => {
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
                      intervalMinutes: 60,
                      cronExpression: routineCron.trim() || null,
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
                  className="sapbot-linear-cta shrink-0 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition"
                >
                  {t("Save", "Simpan")}
                </button>
              </div>
              <label className="flex cursor-pointer items-center gap-2 text-[11px] text-slate-400">
                <input
                  type="checkbox"
                  checked={startPaused}
                  onChange={(e) => setStartPaused(e.target.checked)}
                  className="accent-emerald-500"
                />
                <span>
                  {t(
                    "Create staged inactive until impact preview is approved",
                    "Buat nonaktif bertahap hingga pratinjau dampak disetujui",
                  )}
                </span>
              </label>
            </div>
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
            <div className="grid grid-cols-2 gap-2 md:grid-cols-7">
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
                    className={`flex min-h-[340px] flex-col gap-2 rounded-xl border p-2 transition ${
                      isToday ? "sapbot-calendar-today" : "sapbot-matte-inset border-slate-800/80"
                    }`}
                  >
                    <div className="flex items-center gap-1.5 px-1 py-0.5 text-xs">
                      <span className={isToday ? "font-medium text-slate-200" : "text-slate-400"}>
                        {day.toLocaleDateString(locale, { weekday: "short" })}
                      </span>
                      <span className={`font-bold ${isToday ? "text-slate-200" : "text-slate-200"}`}>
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
                            className={`w-full rounded-lg border p-2 text-left transition ${
                              slot.failed
                                ? "border-rose-500/35 bg-rose-950/35 text-rose-200"
                                : isSel
                                  ? "sapbot-active-chip"
                                  : "sapbot-matte-card border-slate-800/90 hover:border-zinc-500"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="inline-flex items-center gap-1 font-mono text-[10px] text-slate-300">
                                <span
                                  className={`h-1.5 w-1.5 rounded-full ${
                                    slot.failed
                                      ? "bg-[#FF5468]"
                                      : slot.routine.enabled
                                        ? "bg-[#2CE58B]"
                                        : "bg-slate-500"
                                  }`}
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
                            <div className="mt-1 line-clamp-2 text-[11px] font-medium leading-snug text-slate-200">
                              {slot.routine.name}
                            </div>
                          </button>
                        );
                      })}
                      {slots.length === 0 ? (
                        <div className="px-1 py-4 text-[10px] text-slate-600">{t("No runs", "Kosong")}</div>
                      ) : null}
                    </div>

                    {remaining > 0 || expanded ? (
                      <button
                        type="button"
                        onClick={() => setExpandedDayKeys((prev) => ({ ...prev, [key]: !expanded }))}
                        className="px-1 text-left text-[11px] font-semibold text-slate-200 hover:underline"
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
                    className={`min-h-[78px] rounded-xl border p-2 text-left transition ${
                      isToday
                        ? "sapbot-calendar-today"
                        : "sapbot-matte-inset border-slate-800/80 hover:border-zinc-500"
                    } ${!inMonth ? "opacity-45" : ""}`}
                  >
                    <div className={`text-[11px] font-bold ${isToday ? "text-slate-200" : "text-slate-300"}`}>
                      {day.getDate()}
                    </div>
                    <div className="mt-1 space-y-0.5">
                      {slots.slice(0, 2).map((s) => (
                        <div key={s.routine.id} className="truncate font-mono text-[9.5px] text-slate-300">
                          • {s.timeLabel} {s.routine.name}
                        </div>
                      ))}
                      {slots.length > 2 ? (
                        <div className="text-[9.5px] font-semibold text-slate-200">+{slots.length - 2}</div>
                      ) : null}
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="space-y-2">
              {computeSlotsForDay(uniqueRoutines, anchorDate).map((slot) => {
                const agent = agents.find((a) => a.id === slot.routine.agentId);
                return (
                  <div
                    key={slot.routine.id}
                    className="sapbot-matte-inset flex items-center justify-between gap-3 rounded-xl border p-3 text-xs"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="sapbot-matte-inset rounded-lg border px-2 py-1 font-mono text-xs font-semibold text-slate-200">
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
                        <div className="truncate font-semibold text-slate-100">{slot.routine.name}</div>
                        <div className="truncate text-[11px] text-slate-400">{slot.routine.prompt}</div>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void requestToggleRoutine(slot.routine)}
                        className="rounded-lg border border-slate-700 px-2 py-1 text-[11px] text-slate-300 hover:border-zinc-500"
                      >
                        {slot.routine.enabled ? t("Pause", "Jeda") : t("Resume", "Lanjut")}
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await window.sapbot.runRoutineNow(slot.routine.id);
                            await onRefreshData();
                            onFlash(t(`Triggered ${slot.routine.name}`, `Menjalankan ${slot.routine.name}`));
                          } catch (err) {
                            onFlash(
                              err instanceof Error
                                ? err.message
                                : t("Failed to run routine.", "Gagal menjalankan rutinitas."),
                            );
                          }
                        }}
                        className="sapbot-linear-cta inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition"
                      >
                        <Play className="h-3 w-3" />
                        {t("Run", "Jalankan")}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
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
                  <div className="sapbot-matte-inset space-y-2 rounded-xl border border-zinc-500 px-3.5 py-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="font-semibold text-white">{selectedRoutine.name}</div>
                        <div className="truncate text-[11px] text-slate-400">
                          <code className="text-slate-200">
                            {selectedRoutine.cronExpression || `${selectedRoutine.intervalMinutes}m`}
                          </code>{" "}
                          · {selectedRoutine.prompt}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void requestToggleRoutine(selectedRoutine)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-2.5 py-1 text-[11px] text-slate-200 hover:border-zinc-500"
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
                          className="sapbot-linear-cta inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition"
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
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-2.5 py-1 text-[11px] text-slate-200 hover:border-zinc-500"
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
                              className="rounded-lg border border-rose-500/50 bg-rose-500/20 px-2 py-1 text-[11px] font-semibold text-rose-200 hover:bg-rose-500/30"
                            >
                              {t("Confirm", "Hapus")}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteRoutineId(null)}
                              className="rounded-lg border border-slate-700 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-800"
                            >
                              {t("Cancel", "Batal")}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteRoutineId(selectedRoutine.id)}
                            aria-label={t("Delete routine", "Hapus rutinitas")}
                            className="rounded-lg p-1.5 text-rose-400 hover:bg-rose-500/15"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                    {editingRoutineId === selectedRoutine.id && (
                      <form
                        onSubmit={handleSaveEditRoutine}
                        className="space-y-2 border-t border-slate-800/80 pt-2.5"
                      >
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                          <input
                            value={editRoutineName}
                            onChange={(e) => setEditRoutineName(e.target.value)}
                            aria-label={t("Routine title", "Judul rutinitas")}
                            className="sapbot-matte-card rounded-lg border px-2.5 py-1 text-xs text-slate-100"
                          />
                          <input
                            value={editRoutineCron}
                            onChange={(e) => setEditRoutineCron(e.target.value)}
                            aria-label={t("Cron expression", "Ekspresi cron")}
                            placeholder="Cron (*/15 * * * *)"
                            className="sapbot-matte-card rounded-lg border px-2.5 py-1 font-mono text-xs text-slate-100"
                          />
                          <input
                            type="number"
                            min={1}
                            value={editRoutineMinutes}
                            onChange={(e) => setEditRoutineMinutes(Math.max(1, Number(e.target.value) || 60))}
                            aria-label={t("Interval minutes", "Interval menit")}
                            className="sapbot-matte-card rounded-lg border px-2.5 py-1 text-xs text-slate-100"
                          />
                        </div>
                        <textarea
                          rows={2}
                          value={editRoutinePrompt}
                          onChange={(e) => setEditRoutinePrompt(e.target.value)}
                          aria-label={t("Routine prompt", "Prompt rutinitas")}
                          className="sapbot-matte-card w-full rounded-lg border p-2 text-xs text-slate-100"
                        />
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingRoutineId(null)}
                            className="rounded-lg border border-slate-700 px-2.5 py-1 text-[11px] text-slate-300 hover:bg-slate-800"
                          >
                            {t("Cancel", "Batal")}
                          </button>
                          <button
                            type="submit"
                            disabled={
                              savingRoutineEdit || !editRoutineName.trim() || !editRoutinePrompt.trim()
                            }
                            className="sapbot-linear-cta rounded-lg px-3 py-1 text-[11px] font-semibold disabled:opacity-50"
                          >
                            {savingRoutineEdit ? t("Saving...", "Menyimpan...") : t("Save Changes", "Simpan")}
                          </button>
                        </div>
                      </form>
                    )}
                    {routineNotes.length > 0 && (
                      <div className="space-y-1 border-t border-slate-800/80 pt-2">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                          {t("Routine Notepad", "Catatan Rutinitas")}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {routineNotes.slice(0, 8).map((kv) => (
                            <div
                              key={`${kv.namespace}:${kv.key}`}
                              className="rounded-lg border border-slate-800 bg-slate-900/70 px-2 py-1 text-[11px]"
                            >
                              <span className="font-mono text-emerald-300">{kv.key}:</span>{" "}
                              <span className="text-slate-300">{kv.value}</span>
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
        <div className="sapbot-matte-card flex flex-col gap-3 rounded-2xl border p-4 xl:col-span-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-bold text-white">
              <CalendarClock className="h-4 w-4 text-slate-200" />
              <span>{t("Upcoming runs", "Jadwal Mendatang")}</span>
            </div>
            <span className="font-mono text-[10px] text-slate-400">{upcomingRoutines.length}</span>
          </div>

          <div className="space-y-2">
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
                  className="sapbot-matte-inset flex w-full flex-col gap-2 rounded-xl border p-2.5 text-left transition hover:border-zinc-500"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--sapbot-text)]" />
                        <span className="truncate text-xs font-semibold text-slate-100">{r.name}</span>
                      </div>
                      <div className="mt-0.5 truncate text-[10.5px] text-slate-400">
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
              <div className="rounded-xl border border-dashed border-slate-800 px-3 py-6 text-center text-xs text-slate-500">
                {t("No active scheduled routines.", "Belum ada rutinitas aktif.")}
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {/* Bottom Preserved Controls: Routine Flow Handoffs & Agent Waits */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="sapbot-matte-card space-y-3 rounded-2xl border p-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-white">
            <ArrowRightLeft className="h-4 w-4 text-slate-200" />
            <span>{t("Routine Flow Handoff Links", "Tautan Estafet Alur Rutinitas")}</span>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <select
              value={flowRoutineId || (routines[0]?.id ?? "")}
              onChange={(e) => setFlowRoutineId(e.target.value)}
              aria-label={t("Source routine for handoff", "Rutinitas sumber untuk estafet")}
              className="sapbot-matte-inset rounded-xl border px-2.5 py-1.5 text-xs text-slate-100"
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
              className="sapbot-matte-inset rounded-xl border px-2.5 py-1.5 text-xs text-slate-100"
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
              className="sapbot-matte-inset min-w-0 flex-1 rounded-xl border px-2.5 py-1.5 text-xs text-slate-100"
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
              className="sapbot-linear-cta shrink-0 rounded-xl px-3 py-1.5 text-xs font-semibold transition"
            >
              {t("Add Link", "Tambah")}
            </button>
          </div>
          <div className="max-h-36 space-y-1.5 overflow-y-auto">
            {routineFlows.map((link) => {
              const r = routines.find((x) => x.id === link.routineId);
              const toAg = agents.find((a) => a.id === link.toAgentId);
              return (
                <div
                  key={link.id}
                  className="sapbot-matte-inset flex items-center justify-between gap-2 rounded-xl border px-3 py-1.5 text-xs"
                >
                  <div className="min-w-0 flex-1 truncate text-slate-300">
                    <span className="font-semibold text-white">{r?.name ?? link.routineId}</span>{" "}
                    <span className="text-slate-200">→ @{toAg?.name ?? link.toAgentId}</span>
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
                        className="rounded border border-rose-500/50 bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-rose-200"
                      >
                        {t("Confirm", "Hapus")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteFlowId(null)}
                        className="rounded border border-slate-700 px-1.5 py-0.5 text-[10px] text-slate-300"
                      >
                        {t("Cancel", "Batal")}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteFlowId(link.id)}
                      aria-label={t("Delete handoff link", "Hapus tautan estafet")}
                      className="rounded p-1 text-rose-400 hover:bg-rose-500/15"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <div className="sapbot-matte-card space-y-3 rounded-2xl border p-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-white">
            <Hourglass className="h-4 w-4 text-amber-400" />
            <span>{t("Agent Waits & Async Resume Queue", "Antrean Tunggu Agen & Lanjut Otomatis")}</span>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <select
              value={waitAgentId}
              onChange={(e) => setWaitAgentId(e.target.value)}
              aria-label={t("Waiting agent", "Agen yang menunggu")}
              className="sapbot-matte-inset rounded-xl border px-2.5 py-1.5 text-xs text-slate-100"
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
              className="sapbot-matte-inset rounded-xl border px-2.5 py-1.5 text-xs text-slate-100"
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
              className="sapbot-matte-inset min-w-0 flex-1 rounded-xl border px-2.5 py-1.5 text-xs text-slate-100"
            />
            <input
              type="text"
              value={waitNote}
              onChange={(e) => setWaitNote(e.target.value)}
              aria-label={t("Wait note", "Catatan penantian")}
              placeholder={t("Note", "Catatan")}
              className="sapbot-matte-inset w-28 rounded-xl border px-2.5 py-1.5 text-xs text-slate-100"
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
              className="sapbot-linear-cta shrink-0 rounded-xl px-3 py-1.5 text-xs font-semibold transition"
            >
              {t("Queue", "Antre")}
            </button>
          </div>
          <div className="max-h-36 space-y-1.5 overflow-y-auto">
            {agentWaits.map((w) => {
              const ag = agents.find((a) => a.id === w.agentId);
              return (
                <div
                  key={w.id}
                  className="sapbot-matte-inset flex items-center justify-between gap-2 rounded-xl border px-3 py-1.5 text-xs"
                >
                  <div className="min-w-0 flex-1 truncate text-slate-300">
                    <span className="font-semibold text-white">{ag?.name ?? w.agentId}</span> ·{" "}
                    {w.requestText}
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
                      className="rounded border border-slate-700 px-2 py-0.5 text-[10px] text-slate-300 hover:border-rose-400"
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
