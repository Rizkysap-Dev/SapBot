import type { RoutineItem } from "@sapbot/contracts";

export interface RoutineCalendarSlot {
  routine: RoutineItem;
  timeLabel: string;
  sortKey: number;
  isInterval: boolean;
  isQuotaHold: boolean;
  isFailed: boolean;
  isToday: boolean;
}

export interface RoutineCalendarDay {
  dayKey: string;
  date: Date;
  isToday: boolean;
  slots: RoutineCalendarSlot[];
}

export function toCalendarDayKey(date: Date): string {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

export function isSameCalendarDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

export function parseCronFieldMatch(expr: string, val: number, min: number, max: number): boolean {
  const parts = expr.split(",");
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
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
      if (Number.isFinite(num) && (num === val || (max === 6 && num === 7 && val === 0))) {
        return true;
      }
    }
  }
  return false;
}

function parseCronTime(field: string, fallback: number, min: number, max: number): number {
  const first = field.split(",")[0]?.trim() ?? "";
  if (first === "*" || first.startsWith("*/")) {
    return fallback;
  }
  const dashPart = first.split("-")[0] ?? first;
  const parsed = Number.parseInt(dashPart, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

export function computeRoutineSlotsForDay(
  routines: RoutineItem[],
  day: Date,
  nowMs = Date.now(),
): RoutineCalendarSlot[] {
  const slots: RoutineCalendarSlot[] = [];
  const dow = day.getDay();
  const dom = day.getDate();
  const mon = day.getMonth() + 1;
  const nowDate = new Date(nowMs);
  const today = isSameCalendarDay(day, nowDate);
  const yesterday = isSameCalendarDay(day, new Date(nowMs - 86_400_000));

  for (const routine of routines) {
    const cron = routine.cronExpression?.trim();
    const nextRun = routine.nextRunAt ? new Date(routine.nextRunAt) : null;
    const validNextRun = nextRun && !Number.isNaN(nextRun.getTime()) ? nextRun : null;

    let timeLabel = "";
    let sortKey = 9999;
    let isInterval = false;

    if (cron) {
      const fields = cron.split(/\s+/);
      if (fields.length === 5) {
        const [minF, hrF, domF, monF, dowF] = fields as [string, string, string, string, string];
        const dayMatch =
          parseCronFieldMatch(domF, dom, 1, 31) &&
          parseCronFieldMatch(monF, mon, 1, 12) &&
          parseCronFieldMatch(dowF, dow, 0, 6);
        if (!dayMatch) continue;
        const safeHr = parseCronTime(hrF, validNextRun ? validNextRun.getHours() : 8, 0, 23);
        const safeMin = parseCronTime(minF, 0, 0, 59);
        timeLabel = `${String(safeHr).padStart(2, "0")}:${String(safeMin).padStart(2, "0")}`;
        sortKey = safeHr * 60 + safeMin;
      } else {
        continue;
      }
    } else if (validNextRun && isSameCalendarDay(validNextRun, day)) {
      const hh = validNextRun.getHours();
      const mm = validNextRun.getMinutes();
      timeLabel = `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
      sortKey = hh * 60 + mm;
      isInterval = routine.intervalMinutes > 0;
    } else if (routine.enabled && routine.intervalMinutes > 0) {
      const hh = validNextRun ? validNextRun.getHours() : 9;
      const mm = validNextRun ? validNextRun.getMinutes() : 0;
      timeLabel = `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
      sortKey = hh * 60 + mm;
      isInterval = true;
    } else {
      continue;
    }

    const isQuotaHold = Boolean(routine.quotaHoldUntil && Date.parse(routine.quotaHoldUntil) > nowMs);
    const hasErrorStatus = routine.lastStatus === "error" || routine.lastStatus === "failed";
    const isFailed = hasErrorStatus && (today || yesterday);

    slots.push({
      routine,
      timeLabel,
      sortKey,
      isInterval,
      isQuotaHold,
      isFailed,
      isToday: today,
    });
  }

  slots.sort((a, b) => a.sortKey - b.sortKey || a.routine.name.localeCompare(b.routine.name));
  return slots;
}

export function buildRoutineCalendarDays(
  routines: RoutineItem[],
  startDate = new Date(),
  dayCount = 7,
  nowMs = Date.now(),
): RoutineCalendarDay[] {
  const base = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate());
  const nowDate = new Date(nowMs);
  const days: RoutineCalendarDay[] = [];
  for (let offset = 0; offset < dayCount; offset += 1) {
    const date = new Date(base.getFullYear(), base.getMonth(), base.getDate() + offset);
    days.push({
      dayKey: toCalendarDayKey(date),
      date,
      isToday: isSameCalendarDay(date, nowDate),
      slots: computeRoutineSlotsForDay(routines, date, nowMs),
    });
  }
  return days;
}

export function formatCalendarDayPill(
  date: Date,
  language: "id" | "en",
): { weekday: string; dayNum: string } {
  const locale = language === "id" ? "id-ID" : "en-US";
  const weekday = date.toLocaleDateString(locale, { weekday: "short" });
  const dayNum = String(date.getDate());
  return { weekday, dayNum };
}
