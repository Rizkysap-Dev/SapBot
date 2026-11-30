import type { ProviderAccount, UsageSummary } from "@sapbot/contracts";

type AccountUsageEntry = UsageSummary["byAccount"][number];

export function formatCompactTokens(value: number): string {
  const n = Math.max(0, Math.round(value));
  if (n >= 1_000_000) {
    return `${(n / 1_000_000).toFixed(2).replace(/\.00$/, "")}M`;
  }
  if (n >= 1_000) {
    return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}k`;
  }
  return String(n);
}

export function formatUsdShort(costUsd: number): string {
  if (!Number.isFinite(costUsd) || costUsd <= 0) return "$0.00";
  if (costUsd < 0.01) return `$${costUsd.toFixed(4)}`;
  return `$${costUsd.toFixed(2)}`;
}

export function formatUsageCostLabel(params: {
  providerId: string;
  authType?: string | null;
  costUsd: number;
  turns?: number;
  t: (en: string, id: string) => string;
}): string {
  const { providerId, authType, costUsd, turns = 0, t } = params;
  if (providerId === "ollama" || providerId === "lmstudio" || authType === "local") {
    return t("Local ($0)", "Lokal ($0)");
  }
  if (authType === "subscription") {
    return t("Plan quota", "Kuota langganan");
  }
  if (costUsd > 0) {
    return `~est. ${formatUsdShort(costUsd)}`;
  }
  if (turns === 0) {
    return t("No API usage", "Belum ada pemakaian API");
  }
  return t("Price unknown", "Biaya tidak diketahui");
}

export function formatFileSize(sizeBytes: number): string {
  const bytes = Number.isFinite(sizeBytes) ? Math.max(0, sizeBytes) : 0;
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function getAccountPrimaryName(account: { label: string; email?: string | null }): string {
  const email = account.email?.trim();
  return email && email.length > 0 ? email : account.label;
}

export function buildUsageByAccountMap(summary?: UsageSummary | null): Map<string, AccountUsageEntry> {
  const map = new Map<string, AccountUsageEntry>();
  for (const entry of summary?.byAccount ?? []) {
    map.set(entry.accountId, entry);
  }
  return map;
}

export function getAccountUsageBreakdown(
  account: ProviderAccount,
  usageMap: Map<string, AccountUsageEntry>,
): {
  sapbotTokens: number;
  sapbotCostUsd: number;
  sapbotTurns: number;
  cliTokens: number;
  cliSessions: number;
  quotaUsedPercent: number | null;
  quotaWindowMinutes: number | null;
} {
  const tracked = usageMap.get(account.id);
  const sapbotTokens = (tracked?.inputTokens ?? 0) + (tracked?.outputTokens ?? 0);
  const sapbotCostUsd = tracked?.costUsd ?? 0;
  const sapbotTurns = tracked?.turns ?? 0;
  const cliTokens = account.cliInputTokens + account.cliOutputTokens;
  return {
    sapbotTokens,
    sapbotCostUsd,
    sapbotTurns,
    cliTokens,
    cliSessions: account.cliSessions,
    quotaUsedPercent: account.quotaUsedPercent ?? tracked?.quotaUsedPercent ?? null,
    quotaWindowMinutes: account.quotaWindowMinutes ?? tracked?.quotaWindowMinutes ?? null,
  };
}
