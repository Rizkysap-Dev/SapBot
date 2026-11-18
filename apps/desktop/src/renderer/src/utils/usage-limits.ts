import type { UsageLimitWindow, UsageSummary } from "@sapbot/contracts";

export type AccountUsageEntry = UsageSummary["byAccount"][number];

export type QuotaPace = "ahead" | "on" | "under";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export function windowRemainingPercent(window: UsageLimitWindow): number {
  return Math.max(0, Math.min(100, Math.round(100 - window.usedPercent)));
}

export function windowElapsedFraction(window: UsageLimitWindow, nowMs = Date.now()): number | null {
  if (!window.resetsAt || !window.windowDurationMins) return null;
  const resetMs = Date.parse(window.resetsAt);
  if (!Number.isFinite(resetMs)) return null;
  const durationMs = window.windowDurationMins * MINUTE_MS;
  if (durationMs <= 0) return null;
  return Math.max(0, Math.min(1, (durationMs - (resetMs - nowMs)) / durationMs));
}

export function windowEvenPaceLeftPercent(window: UsageLimitWindow, nowMs = Date.now()): number | null {
  const elapsed = windowElapsedFraction(window, nowMs);
  if (elapsed === null) return null;
  return Math.round((1 - elapsed) * 100);
}

export function windowPaceStatus(window: UsageLimitWindow, nowMs = Date.now()): QuotaPace | null {
  const elapsed = windowElapsedFraction(window, nowMs);
  if (elapsed === null) return null;
  const diff = window.usedPercent - elapsed * 100;
  if (diff > 5) return "ahead";
  if (diff < -5) return "under";
  return "on";
}

export function formatDurationShort(ms: number): string {
  const clamped = Math.max(0, ms);
  const days = Math.floor(clamped / DAY_MS);
  const hours = Math.floor((clamped % DAY_MS) / HOUR_MS);
  const mins = Math.floor((clamped % HOUR_MS) / MINUTE_MS);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${Math.max(1, mins)}m`;
}

export function formatResetCountdown(resetsAt: string | null | undefined, nowMs = Date.now()): string | null {
  if (!resetsAt) return null;
  const resetMs = Date.parse(resetsAt);
  if (!Number.isFinite(resetMs)) return null;
  if (resetMs <= nowMs) return "resets now";
  if (resetMs - nowMs < MINUTE_MS) return "< 1m";
  return formatDurationShort(resetMs - nowMs);
}

export function formatCheckedAgo(checkedAt: string | null | undefined, nowMs = Date.now()): string | null {
  if (!checkedAt) return null;
  const ms = Date.parse(checkedAt);
  if (!Number.isFinite(ms)) return null;
  const delta = Math.max(0, nowMs - ms);
  if (delta < 10_000) return "just now";
  if (delta < MINUTE_MS) return `${Math.floor(delta / 1000)}s ago`;
  if (delta < HOUR_MS) return `${Math.floor(delta / MINUTE_MS)}m ago`;
  return `${Math.floor(delta / HOUR_MS)}h ago`;
}

export interface ProviderUsagePoolGroup {
  providerId: string;
  accounts: AccountUsageEntry[];
  hasWindows: boolean;
  latestCheckedAt: string | null;
}

export function groupAccountsByProviderPool(accounts: AccountUsageEntry[]): ProviderUsagePoolGroup[] {
  const map = new Map<string, AccountUsageEntry[]>();
  for (const acc of accounts) {
    // Only include accounts that represent real configured/discovered accounts or have live limit data
    if (acc.accountId.startsWith("default:") && !acc.usageLimits && acc.quotaUsedPercent === null) {
      continue;
    }
    const list = map.get(acc.providerId) ?? [];
    list.push(acc);
    map.set(acc.providerId, list);
  }

  return [...map.entries()].map(([providerId, list]) => {
    let latestCheckedAt: string | null = null;
    let hasWindows = false;
    for (const acc of list) {
      if (acc.usageLimits?.windows.length) hasWindows = true;
      else if (acc.quotaUsedPercent !== null) hasWindows = true;
      const checked = acc.usageLimits?.checkedAt ?? null;
      if (checked && (!latestCheckedAt || Date.parse(checked) > Date.parse(latestCheckedAt))) {
        latestCheckedAt = checked;
      }
    }
    return {
      providerId,
      accounts: list,
      hasWindows,
      latestCheckedAt,
    };
  });
}
