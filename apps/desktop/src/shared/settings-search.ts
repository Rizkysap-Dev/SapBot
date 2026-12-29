export type PersonalTabId =
  | "general"
  | "appearance"
  | "notifications"
  | "voice"
  | "profile"
  | "mobile-connect"
  | "app-behavior"
  | "computer-use"
  | "updates";

export type ServerSectionId =
  | "general"
  | "personality"
  | "agents"
  | "memory"
  | "security"
  | "vault"
  | "desktop"
  | "mcp"
  | "storage"
  | "sites"
  | "providers"
  | "import"
  | "transfer"
  | "routines"
  | "browser-profiles"
  | "connectors"
  | "audit";

export interface SettingsSearchRow {
  mode: "personal" | "server";
  tab: PersonalTabId | ServerSectionId;
  title: string;
  titleId: string;
  description: string;
  descriptionId: string;
  keywords: string;
}

/**
 * Order-independent multi-token filter for Desktop Settings search across EN & ID
 * titles, descriptions, and visible-panel keywords (SB-036).
 */
export function filterDesktopSettingsSearch(
  query: string,
  rows: readonly SettingsSearchRow[],
): SettingsSearchRow[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [];
  const tokens = normalized.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  return rows.filter((row) => {
    const haystack =
      `${row.title} ${row.titleId} ${row.description} ${row.descriptionId} ${row.keywords}`.toLowerCase();
    return tokens.every((token) => haystack.includes(token));
  });
}
