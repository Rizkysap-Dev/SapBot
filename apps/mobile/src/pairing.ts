import { deleteStorageItem, readStorageItem, writeStorageItem } from "./storage";

export interface PairedHostConfig {
  url: string;
  token: string;
  name: string;
  environmentId?: string;
  fallbackUrls?: string[];
  deviceId?: string;
  username?: string;
  mode?: "local" | "vps";
  routeMode?: "auto" | "pinned";
}

const PAIRING_STORAGE_KEY = "sapbot.paired_host.v1";

export function normalizeRouteUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    const cleanPath = parsed.pathname === "/" ? "" : parsed.pathname.replace(/\/+$/, "");
    return `${parsed.origin}${cleanPath}`;
  } catch {
    return null;
  }
}

export function dedupeFallbackUrls(primaryUrl: string, rawUrls?: string[]): string[] {
  const normalizedPrimary = normalizeRouteUrl(primaryUrl) ?? primaryUrl.trim().replace(/\/+$/, "");
  const out: string[] = [];
  const seen = new Set<string>([normalizedPrimary]);
  for (const candidate of rawUrls ?? []) {
    const normalized = normalizeRouteUrl(candidate);
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      out.push(normalized);
    }
  }
  return out;
}

export function sanitizePairedHostConfig(config: PairedHostConfig): PairedHostConfig {
  const url = normalizeRouteUrl(config.url) ?? config.url.trim().replace(/\/+$/, "");
  const fallbackUrls = dedupeFallbackUrls(url, config.fallbackUrls);
  const sanitized: PairedHostConfig = {
    url,
    token: config.token.trim(),
    name: config.name.trim() || "SapBot Mac",
  };
  if (config.environmentId?.trim()) sanitized.environmentId = config.environmentId.trim();
  if (fallbackUrls.length > 0) sanitized.fallbackUrls = fallbackUrls;
  if (config.deviceId?.trim()) sanitized.deviceId = config.deviceId.trim();
  if (config.username?.trim()) sanitized.username = config.username.trim();
  if (config.mode === "local" || config.mode === "vps") sanitized.mode = config.mode;
  if (config.routeMode === "auto" || config.routeMode === "pinned") sanitized.routeMode = config.routeMode;
  return sanitized;
}

export async function loadPairedHost(): Promise<PairedHostConfig | null> {
  const raw = await readStorageItem(PAIRING_STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PairedHostConfig>;
    if (
      typeof parsed.url === "string" &&
      parsed.url.length > 0 &&
      typeof parsed.token === "string" &&
      parsed.token.length > 0
    ) {
      return sanitizePairedHostConfig({
        url: parsed.url,
        token: parsed.token,
        name: typeof parsed.name === "string" && parsed.name ? parsed.name : "SapBot Mac",
        environmentId: typeof parsed.environmentId === "string" ? parsed.environmentId : undefined,
        fallbackUrls: Array.isArray(parsed.fallbackUrls)
          ? parsed.fallbackUrls.filter((u): u is string => typeof u === "string")
          : undefined,
        deviceId: typeof parsed.deviceId === "string" ? parsed.deviceId : undefined,
        username: typeof parsed.username === "string" ? parsed.username : undefined,
        mode: parsed.mode === "vps" ? "vps" : parsed.mode === "local" ? "local" : undefined,
        routeMode:
          parsed.routeMode === "pinned" ? "pinned" : parsed.routeMode === "auto" ? "auto" : undefined,
      });
    }
    return null;
  } catch {
    return null;
  }
}

export async function savePairedHost(config: PairedHostConfig): Promise<void> {
  const normalized = sanitizePairedHostConfig(config);
  await writeStorageItem(PAIRING_STORAGE_KEY, JSON.stringify(normalized));
}

export async function clearPairedHost(): Promise<void> {
  await deleteStorageItem(PAIRING_STORAGE_KEY);
}
