export interface TimezoneSelectOption {
  value: string;
  label: string;
}

/**
 * Curated global fallback covering every major region when a runtime lacks
 * `Intl.supportedValuesOf("timeZone")`. Modern Node 22+, Bun, Chromium, and
 * Hermes/JSC return the full ~400+ official IANA database dynamically.
 */
export const FALLBACK_GLOBAL_IANA_TIMEZONES: readonly string[] = [
  "UTC",
  "Pacific/Honolulu",
  "America/Anchorage",
  "America/Los_Angeles",
  "America/Vancouver",
  "America/Denver",
  "America/Phoenix",
  "America/Chicago",
  "America/Mexico_City",
  "America/New_York",
  "America/Toronto",
  "America/Bogota",
  "America/Lima",
  "America/Santiago",
  "America/Halifax",
  "America/Sao_Paulo",
  "America/Argentina/Buenos_Aires",
  "Atlantic/Reykjavik",
  "Europe/London",
  "Europe/Dublin",
  "Europe/Lisbon",
  "Europe/Paris",
  "Europe/Berlin",
  "Europe/Amsterdam",
  "Europe/Madrid",
  "Europe/Rome",
  "Europe/Zurich",
  "Europe/Stockholm",
  "Europe/Warsaw",
  "Europe/Athens",
  "Europe/Helsinki",
  "Europe/Istanbul",
  "Europe/Kyiv",
  "Africa/Casablanca",
  "Africa/Lagos",
  "Africa/Cairo",
  "Africa/Johannesburg",
  "Africa/Nairobi",
  "Asia/Riyadh",
  "Asia/Dubai",
  "Asia/Tehran",
  "Asia/Karachi",
  "Asia/Kolkata",
  "Asia/Kathmandu",
  "Asia/Dhaka",
  "Asia/Yangon",
  "Asia/Bangkok",
  "Asia/Ho_Chi_Minh",
  "Asia/Jakarta",
  "Asia/Singapore",
  "Asia/Kuala_Lumpur",
  "Asia/Manila",
  "Asia/Makassar",
  "Asia/Hong_Kong",
  "Asia/Taipei",
  "Asia/Shanghai",
  "Asia/Jayapura",
  "Asia/Seoul",
  "Asia/Tokyo",
  "Australia/Perth",
  "Australia/Adelaide",
  "Australia/Brisbane",
  "Australia/Sydney",
  "Australia/Melbourne",
  "Pacific/Auckland",
  "Pacific/Fiji",
];

/** Returns true when `tz` is a valid IANA timezone identifier in this runtime. */
export function isValidIanaTimezone(tz: string): boolean {
  const trimmed = tz.trim();
  if (!trimmed) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
}

/** Returns true when `tz` is `"local"` or a valid IANA timezone identifier in this runtime. */
export function isValidDailyBriefTimezone(tz: string): boolean {
  const trimmed = tz.trim();
  if (!trimmed) return false;
  if (trimmed.toLowerCase() === "local") return true;
  return isValidIanaTimezone(trimmed);
}

export interface TimezoneWallClockParts {
  dateKey: string;
  hour: number;
  minute: number;
  minutesOfDay: number;
  validTimezone: boolean;
  fallbackUsed: boolean;
  effectiveTimezone: string;
  warning: string | null;
}

/**
 * Resolves YYYY-MM-DD, hour (0-23), and minute (0-59) in the requested IANA timezone
 * (or host local time when `"local"`), reporting explicitly if an invalid legacy timezone
 * caused a fallback to host local time.
 */
export function resolveTimezoneWallClockParts(now: Date, timezone: string): TimezoneWallClockParts {
  const tz = timezone.trim();
  const wantsLocal = !tz || tz.toLowerCase() === "local";
  if (!wantsLocal) {
    try {
      const formatter = new Intl.DateTimeFormat("en-CA", {
        timeZone: tz,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      });
      const parts = formatter.formatToParts(now);
      const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
      const year = get("year");
      const month = get("month");
      const day = get("day");
      const hour = Number.parseInt(get("hour"), 10);
      const minute = Number.parseInt(get("minute"), 10);
      if (year && month && day && Number.isFinite(hour) && Number.isFinite(minute)) {
        const safeHour = hour === 24 ? 0 : hour;
        return {
          dateKey: `${year}-${month}-${day}`,
          hour: safeHour,
          minute,
          minutesOfDay: safeHour * 60 + minute,
          validTimezone: true,
          fallbackUsed: false,
          effectiveTimezone: tz,
          warning: null,
        };
      }
    } catch {
      // Invalid legacy timezone -> fall back to host local time with explicit warning
    }
  }

  const year = String(now.getFullYear());
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  const hour = now.getHours();
  const minute = now.getMinutes();
  const invalidLegacy = !wantsLocal;
  return {
    dateKey: `${year}-${month}-${day}`,
    hour,
    minute,
    minutesOfDay: hour * 60 + minute,
    validTimezone: !invalidLegacy,
    fallbackUsed: invalidLegacy,
    effectiveTimezone: detectSystemTimezone(),
    warning: invalidLegacy
      ? `Invalid IANA timezone "${tz}"; falling back to host local time (${detectSystemTimezone()}). Update Daily Brief timezone to a valid IANA identifier (e.g. UTC, America/New_York, Europe/London, or Asia/Tokyo).`
      : null,
  };
}

export interface NextDailyBriefRunPreview {
  slot: "morning" | "evening" | null;
  nextRunAtIso: string | null;
  localDateKey: string | null;
  localTime: string | null;
  timezone: string;
  validTimezone: boolean;
  warning: string | null;
}

/**
 * Computes the exact next scheduled Daily Brief execution time (handling cross-timezone day
 * boundaries and DST spring-forward/fall-back transitions accurately) for previewing
 * schedules before saving.
 */
export function computeNextDailyBriefSchedule(
  config: {
    enabled: boolean;
    hour: number;
    minute: number;
    eveningEnabled?: boolean;
    eveningHour?: number;
    eveningMinute?: number;
    timezone: string;
    lastScheduledDateKey?: string | null;
    lastEveningDateKey?: string | null;
  },
  now: Date = new Date(),
): NextDailyBriefRunPreview {
  const probe = resolveTimezoneWallClockParts(now, config.timezone);
  const slots: Array<{
    slot: "morning" | "evening";
    targetMinutes: number;
    lastDeliveredKey: string | null;
  }> = [];
  if (config.enabled) {
    slots.push({
      slot: "morning",
      targetMinutes: config.hour * 60 + config.minute,
      lastDeliveredKey: config.lastScheduledDateKey ?? null,
    });
  }
  if (config.eveningEnabled) {
    slots.push({
      slot: "evening",
      targetMinutes: (config.eveningHour ?? 18) * 60 + (config.eveningMinute ?? 0),
      lastDeliveredKey: config.lastEveningDateKey ?? null,
    });
  }
  if (slots.length === 0) {
    return {
      slot: null,
      nextRunAtIso: null,
      localDateKey: null,
      localTime: null,
      timezone: probe.effectiveTimezone,
      validTimezone: probe.validTimezone,
      warning: probe.warning,
    };
  }

  // Scan forward in 1-minute steps up to 48 hours (handles DST skipped/repeated hours accurately)
  const startMinuteMs = Math.ceil(now.getTime() / 60_000) * 60_000;
  for (let step = 0; step <= 48 * 60; step += 1) {
    const candidate = new Date(startMinuteMs + step * 60_000);
    const local = resolveTimezoneWallClockParts(candidate, config.timezone);
    for (const s of slots) {
      if (s.lastDeliveredKey === local.dateKey) continue;
      if (local.minutesOfDay >= s.targetMinutes) {
        // Only trigger on the first minute that reaches or crosses targetMinutes for this dateKey
        const prevMinute = new Date(candidate.getTime() - 60_000);
        const prevLocal = resolveTimezoneWallClockParts(prevMinute, config.timezone);
        const crossed =
          step === 0 || prevLocal.dateKey !== local.dateKey || prevLocal.minutesOfDay < s.targetMinutes;
        if (crossed) {
          return {
            slot: s.slot,
            nextRunAtIso: candidate.toISOString(),
            localDateKey: local.dateKey,
            localTime: `${String(local.hour).padStart(2, "0")}:${String(local.minute).padStart(2, "0")}`,
            timezone: local.effectiveTimezone,
            validTimezone: local.validTimezone,
            warning: local.warning,
          };
        }
      }
    }
  }

  return {
    slot: null,
    nextRunAtIso: null,
    localDateKey: null,
    localTime: null,
    timezone: probe.effectiveTimezone,
    validTimezone: probe.validTimezone,
    warning: probe.warning,
  };
}

/** Detects the current runtime's IANA timezone, falling back cleanly to `"UTC"`. */
export function detectSystemTimezone(): string {
  try {
    const resolved = Intl.DateTimeFormat().resolvedOptions().timeZone?.trim();
    if (resolved && isValidIanaTimezone(resolved)) {
      return resolved;
    }
  } catch {
    // Fall back to neutral UTC when Intl is restricted.
  }
  return "UTC";
}

/** Formats the current UTC offset for an IANA timezone (e.g. `"UTC+07:00"`, `"UTC-05:00"`, `"UTC"`). */
export function formatTimezoneOffset(tz: string, now: Date = new Date()): string {
  const trimmed = tz.trim();
  if (!trimmed || trimmed.toUpperCase() === "UTC") return "UTC";
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: trimmed,
      timeZoneName: "shortOffset",
    }).formatToParts(now);
    const raw = parts.find((p) => p.type === "timeZoneName")?.value ?? "";
    if (!raw || raw === "GMT" || raw === "UTC") return "UTC";
    const match = /^GMT([+-])(\d{1,2})(?::?(\d{2}))?$/.exec(raw);
    if (match) {
      const sign = match[1] ?? "+";
      const hours = (match[2] ?? "00").padStart(2, "0");
      const mins = (match[3] ?? "00").padStart(2, "0");
      return `UTC${sign}${hours}:${mins}`;
    }
    return raw.replace(/^GMT/, "UTC");
  } catch {
    return "";
  }
}

/** Formats a human-readable global IANA option label (e.g. `"America/New_York (UTC-05:00)"`). */
export function formatTimezoneOptionLabel(tz: string, now: Date = new Date()): string {
  const trimmed = tz.trim();
  if (!trimmed) return "";
  if (trimmed.toUpperCase() === "UTC") return "UTC (UTC+00:00)";
  const offset = formatTimezoneOffset(trimmed, now);
  return offset ? `${trimmed} (${offset})` : trimmed;
}

/**
 * Returns all official IANA timezones supported by the runtime (via
 * `Intl.supportedValuesOf("timeZone")`) plus `"UTC"` and any preserved custom values.
 */
export function listIanaTimezones(extraValues: ReadonlyArray<string | null | undefined> = []): string[] {
  const seen = new Set<string>();
  const add = (value: string | null | undefined) => {
    const clean = value?.trim();
    if (clean) seen.add(clean);
  };

  for (const tz of FALLBACK_GLOBAL_IANA_TIMEZONES) add(tz);

  try {
    const intlWithSupported = Intl as typeof Intl & {
      supportedValuesOf?: (key: string) => string[];
    };
    const supported = intlWithSupported.supportedValuesOf?.("timeZone");
    if (Array.isArray(supported) && supported.length > 0) {
      for (const tz of supported) add(tz);
    }
  } catch {
    // Keep curated global fallback when Intl.supportedValuesOf is unavailable.
  }

  add("UTC");
  for (const extra of extraValues) {
    const trimmed = extra?.trim();
    if (trimmed && trimmed.toLowerCase() !== "local") {
      add(trimmed);
    }
  }

  return Array.from(seen).sort((a, b) => {
    if (a === "UTC") return -1;
    if (b === "UTC") return 1;
    return a.localeCompare(b);
  });
}

export interface BuildTimezoneSelectOptionsInput {
  currentValue?: string | null;
  specialOption?: { value: string; label: string };
  deviceTimezoneLabel?: (tz: string, offset: string) => string;
  now?: Date;
}

/**
 * Builds deduplicated global IANA `<select>` / picker options for any user worldwide,
 * optionally leading with a special follow-host option and the user's detected device timezone.
 */
export function buildTimezoneSelectOptions(
  input: BuildTimezoneSelectOptionsInput = {},
): TimezoneSelectOption[] {
  const now = input.now ?? new Date();
  const options: TimezoneSelectOption[] = [];
  const emitted = new Set<string>();

  if (input.specialOption) {
    options.push(input.specialOption);
    emitted.add(input.specialOption.value);
  }

  const detected = detectSystemTimezone();
  if (input.deviceTimezoneLabel && detected && !emitted.has(detected)) {
    const offset = formatTimezoneOffset(detected, now) || "UTC";
    options.push({
      value: detected,
      label: input.deviceTimezoneLabel(detected, offset),
    });
    emitted.add(detected);
  }

  const current = input.currentValue?.trim() ?? "";
  const zones = listIanaTimezones([current]);
  for (const tz of zones) {
    if (emitted.has(tz)) continue;
    emitted.add(tz);
    options.push({
      value: tz,
      label: formatTimezoneOptionLabel(tz, now),
    });
  }

  if (current && !emitted.has(current)) {
    options.unshift({
      value: current,
      label: formatTimezoneOptionLabel(current, now) || current,
    });
  }

  return options;
}
