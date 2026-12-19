function matchCronField(field: string, value: number, min: number, max: number): boolean {
  const trimmed = field.trim();
  if (trimmed === "*") return true;

  for (const part of trimmed.split(",")) {
    const [rangePart, stepStr] = part.split("/");
    const step = stepStr ? Number.parseInt(stepStr, 10) : 1;
    if (!Number.isFinite(step) || step <= 0) continue;

    let start = min;
    let end = max;
    if (rangePart && rangePart !== "*") {
      if (rangePart.includes("-")) {
        const [a, b] = rangePart.split("-").map((n) => Number.parseInt(n, 10));
        if (Number.isFinite(a) && Number.isFinite(b)) {
          start = a ?? min;
          end = b ?? max;
        }
      } else {
        const exact = Number.parseInt(rangePart, 10);
        if (Number.isFinite(exact)) {
          if (!stepStr) {
            if (value === exact) return true;
            continue;
          }
          start = exact;
        }
      }
    }

    if (value >= start && value <= end && (value - start) % step === 0) {
      return true;
    }
  }
  return false;
}

function isValidCronField(field: string, min: number, max: number): boolean {
  const trimmed = field.trim();
  if (!trimmed || !/^[\d*,/-]+$/.test(trimmed)) return false;
  for (const part of trimmed.split(",")) {
    if (!part) return false;
    const segments = part.split("/");
    if (segments.length > 2) return false;
    const [rangePart, stepStr] = segments;
    if (stepStr !== undefined) {
      if (!/^\d+$/.test(stepStr)) return false;
      const step = Number.parseInt(stepStr, 10);
      if (!Number.isFinite(step) || step <= 0 || step > max) return false;
    }
    if (!rangePart) return false;
    if (rangePart === "*") continue;
    if (rangePart.includes("-")) {
      const bounds = rangePart.split("-");
      if (bounds.length !== 2 || !bounds[0] || !bounds[1]) return false;
      if (!/^\d+$/.test(bounds[0]) || !/^\d+$/.test(bounds[1])) return false;
      const a = Number.parseInt(bounds[0], 10);
      const b = Number.parseInt(bounds[1], 10);
      if (a < min || a > max || b < min || b > max || a > b) return false;
    } else {
      if (!/^\d+$/.test(rangePart)) return false;
      const val = Number.parseInt(rangePart, 10);
      if (val < min || val > max) return false;
    }
  }
  return true;
}

const DATE_FORMATTER_CACHE = new Map<string, Intl.DateTimeFormat>();

function getCachedDateFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = DATE_FORMATTER_CACHE.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hour12: false,
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      weekday: "short",
    });
    if (DATE_FORMATTER_CACHE.size >= 64) {
      const oldestKey = DATE_FORMATTER_CACHE.keys().next().value;
      if (oldestKey) DATE_FORMATTER_CACHE.delete(oldestKey);
    }
    DATE_FORMATTER_CACHE.set(timeZone, formatter);
  }
  return formatter;
}

const MAX_DAYS_IN_MONTH: Record<number, number> = {
  1: 31,
  2: 29,
  3: 31,
  4: 30,
  5: 31,
  6: 30,
  7: 31,
  8: 31,
  9: 30,
  10: 31,
  11: 30,
  12: 31,
};

function hasPossibleCalendarDay(domField: string, monField: string): boolean {
  for (let month = 1; month <= 12; month += 1) {
    if (!matchCronField(monField, month, 1, 12)) continue;
    const maxDays = MAX_DAYS_IN_MONTH[month] ?? 31;
    for (let day = 1; day <= maxDays; day += 1) {
      if (matchCronField(domField, day, 1, 31)) {
        return true;
      }
    }
  }
  return false;
}

function getZonedDateParts(
  date: Date,
  timeZone?: string,
): { minute: number; hour: number; day: number; month: number; dow: number } {
  const tz = timeZone?.trim();
  if (tz) {
    try {
      const formatter = getCachedDateFormatter(tz);
      const parts = formatter.formatToParts(date);
      const getNum = (type: Intl.DateTimeFormatPartTypes) => {
        const val = parts.find((p) => p.type === type)?.value;
        return val ? Number.parseInt(val, 10) : Number.NaN;
      };
      const weekdayStr = parts.find((p) => p.type === "weekday")?.value ?? "";
      const dowMap: Record<string, number> = {
        Sun: 0,
        Mon: 1,
        Tue: 2,
        Wed: 3,
        Thu: 4,
        Fri: 5,
        Sat: 6,
      };
      const minute = getNum("minute");
      const rawHour = getNum("hour");
      const hour = rawHour === 24 ? 0 : rawHour;
      const day = getNum("day");
      const month = getNum("month");
      const dow = dowMap[weekdayStr] ?? date.getDay();
      if (
        Number.isFinite(minute) &&
        Number.isFinite(hour) &&
        Number.isFinite(day) &&
        Number.isFinite(month)
      ) {
        return { minute, hour, day, month, dow };
      }
    } catch {
      // Invalid IANA timezone; fall back to local runtime timezone
    }
  }
  return {
    minute: date.getMinutes(),
    hour: date.getHours(),
    day: date.getDate(),
    month: date.getMonth() + 1,
    dow: date.getDay(),
  };
}

export function isValidCronExpression(expr: string): boolean {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) return false;
  const [minField, hourField, domField, monField, dowField] = parts as [
    string,
    string,
    string,
    string,
    string,
  ];
  return (
    isValidCronField(minField, 0, 59) &&
    isValidCronField(hourField, 0, 23) &&
    isValidCronField(domField, 1, 31) &&
    isValidCronField(monField, 1, 12) &&
    isValidCronField(dowField, 0, 7) &&
    hasPossibleCalendarDay(domField, monField)
  );
}

export function matchesCron(expr: string, date: Date, timeZone?: string): boolean {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) return false;
  const [minField, hourField, domField, monField, dowField] = parts as [
    string,
    string,
    string,
    string,
    string,
  ];
  const { minute, hour, day, month, dow } = getZonedDateParts(date, timeZone);
  const dowMatched =
    dow === 0
      ? matchCronField(dowField, 0, 0, 7) || matchCronField(dowField, 7, 0, 7)
      : matchCronField(dowField, dow, 0, 7);
  return (
    matchCronField(minField, minute, 0, 59) &&
    matchCronField(hourField, hour, 0, 23) &&
    matchCronField(domField, day, 1, 31) &&
    matchCronField(monField, month, 1, 12) &&
    dowMatched
  );
}

export function computeNextRunIso(
  cronExpression: string | null | undefined,
  intervalMinutes: number,
  fromDate: Date = new Date(),
  timeZone?: string,
): string {
  const baseDate = Number.isNaN(fromDate.getTime()) ? new Date() : fromDate;
  const expr = cronExpression?.trim();
  if (expr && !isValidCronExpression(expr)) throw new Error("Invalid cron schedule");
  if (expr) {
    const [minField, hourField, domField, monField, dowField] = expr.split(/\s+/) as [
      string,
      string,
      string,
      string,
      string,
    ];
    let candidateMs = baseDate.getTime();
    candidateMs = candidateMs - (candidateMs % 60_000) + 60_000;
    // A leap day constrained to one weekday may be decades away. Never switch to interval mode.
    const maxHorizonMs = baseDate.getTime() + 40 * 366 * 24 * 60 * 60_000;
    const maxSteps = 60_000;
    for (let step = 0; step < maxSteps && candidateMs <= maxHorizonMs; step += 1) {
      const parts = getZonedDateParts(new Date(candidateMs), timeZone);
      const dowMatched =
        parts.dow === 0
          ? matchCronField(dowField, 0, 0, 7) || matchCronField(dowField, 7, 0, 7)
          : matchCronField(dowField, parts.dow, 0, 7);
      const dayMatches =
        matchCronField(monField, parts.month, 1, 12) &&
        matchCronField(domField, parts.day, 1, 31) &&
        dowMatched;
      if (!dayMatches) {
        // Jump ahead cleanly toward midnight without overshooting across DST transitions
        if (parts.hour < 22) {
          const advanceMins = Math.max(1, (22 - parts.hour) * 60 - parts.minute);
          candidateMs += advanceMins * 60_000;
        } else {
          const advanceMins = Math.max(1, 60 - parts.minute);
          candidateMs += advanceMins * 60_000;
        }
        continue;
      }
      if (!matchCronField(hourField, parts.hour, 0, 23)) {
        const advanceMins = Math.max(1, 60 - parts.minute);
        candidateMs += advanceMins * 60_000;
        continue;
      }
      if (matchCronField(minField, parts.minute, 0, 59)) {
        return new Date(candidateMs).toISOString();
      }
      candidateMs += 60_000;
    }
    throw new Error("Cron schedule has no reachable next occurrence");
  }
  const safeMinutes = Math.max(1, intervalMinutes || 60);
  return new Date(baseDate.getTime() + safeMinutes * 60_000).toISOString();
}

/**
 * Counts how many scheduled slots elapsed between `scheduledNextIso` and `now`
 * so downtime recovery can coalesce missed slots into one catch-up fire or fast-forward.
 */
export function countMissedCronOccurrences(
  cronExpression: string | null | undefined,
  intervalMinutes: number,
  scheduledNextIso: string | null | undefined,
  now: Date = new Date(),
  timeZone?: string,
  maxSlots = 50,
): number {
  if (!scheduledNextIso) return 0;
  const startMs = Date.parse(scheduledNextIso);
  const nowMs = now.getTime();
  if (!Number.isFinite(startMs) || startMs >= nowMs) return 0;

  let count = 1;
  let cursor = new Date(startMs);
  for (let i = 0; i < maxSlots - 1; i += 1) {
    const nextIso = computeNextRunIso(cronExpression, intervalMinutes, cursor, timeZone);
    const nextMs = Date.parse(nextIso);
    if (!Number.isFinite(nextMs) || nextMs <= cursor.getTime() || nextMs > nowMs) {
      break;
    }
    count += 1;
    cursor = new Date(nextMs);
  }
  return count;
}

/**
 * Extracts a retry backoff duration (with +60s safety slack) from HTTP 429 / quota
 * exhaustion errors so scheduled routines pause cleanly instead of hammering a limited key.
 */
export function extractRateLimitHoldSeconds(errorMessage: string | null | undefined): number | null {
  const msg = (errorMessage ?? "").trim();
  if (!msg) return null;
  const looksRateLimited =
    /\b429\b|\brate[\s_-]?limit|\btoo many requests\b|\bquota\s*(?:exceeded|exhausted|limit)\b|\bretry[\s_-]?after\b/i.test(
      msg,
    );
  if (!looksRateLimited) return null;

  const explicitSec = msg.match(
    /(?:retry[\s_-]?after|try again in|retry in|wait)\s*[:=]?\s*(\d{1,5})\s*(s|sec|seconds|m|min|minutes|h|hr|hours)?\b/i,
  );
  if (explicitSec?.[1]) {
    const num = Number.parseInt(explicitSec[1], 10);
    const unit = (explicitSec[2] ?? "s").toLowerCase();
    const rawSeconds = unit.startsWith("h") ? num * 3600 : unit.startsWith("m") ? num * 60 : num;
    return Math.min(21_600, Math.max(90, rawSeconds + 60));
  }
  return 300;
}
