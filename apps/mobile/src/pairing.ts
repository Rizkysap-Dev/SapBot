import { deleteStorageItem, readStorageItem, writeStorageItem } from "./storage";

export interface PairedHostConfig {
  id?: string;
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

interface PairedHostsStoreV2 {
  version: 2;
  activeHostId: string | null;
  hosts: PairedHostConfig[];
}

const LEGACY_PAIRING_STORAGE_KEY = "sapbot.paired_host.v1";
const MULTI_PAIRING_STORAGE_KEY = "sapbot.paired_hosts.v2";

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

export function getPairedHostKey(config: Pick<PairedHostConfig, "id" | "environmentId" | "url">): string {
  if (config.id?.trim()) return config.id.trim();
  if (config.environmentId?.trim()) return `env:${config.environmentId.trim()}`;
  const cleanUrl = normalizeRouteUrl(config.url) ?? config.url.trim().replace(/\/+$/, "");
  return `url:${cleanUrl}`;
}

export function sanitizePairedHostConfig(config: PairedHostConfig): PairedHostConfig {
  const url = normalizeRouteUrl(config.url) ?? config.url.trim().replace(/\/+$/, "");
  const fallbackUrls = dedupeFallbackUrls(url, config.fallbackUrls);
  const sanitized: PairedHostConfig = {
    id: getPairedHostKey({ id: config.id, environmentId: config.environmentId, url }),
    url,
    token: config.token.trim(),
    name: config.name.trim() || "SapBot Host",
  };
  if (config.environmentId?.trim()) sanitized.environmentId = config.environmentId.trim();
  if (fallbackUrls.length > 0) sanitized.fallbackUrls = fallbackUrls;
  if (config.deviceId?.trim()) sanitized.deviceId = config.deviceId.trim();
  if (config.username?.trim()) sanitized.username = config.username.trim();
  if (config.mode === "local" || config.mode === "vps") sanitized.mode = config.mode;
  if (config.routeMode === "auto" || config.routeMode === "pinned") sanitized.routeMode = config.routeMode;
  return sanitized;
}

function parseHostCandidate(raw: unknown): PairedHostConfig | null {
  if (!raw || typeof raw !== "object") return null;
  const parsed = raw as Partial<PairedHostConfig>;
  if (
    typeof parsed.url === "string" &&
    parsed.url.length > 0 &&
    typeof parsed.token === "string" &&
    parsed.token.length > 0
  ) {
    return sanitizePairedHostConfig({
      id: typeof parsed.id === "string" ? parsed.id : undefined,
      url: parsed.url,
      token: parsed.token,
      name: typeof parsed.name === "string" && parsed.name ? parsed.name : "SapBot Host",
      environmentId: typeof parsed.environmentId === "string" ? parsed.environmentId : undefined,
      fallbackUrls: Array.isArray(parsed.fallbackUrls)
        ? parsed.fallbackUrls.filter((u): u is string => typeof u === "string")
        : undefined,
      deviceId: typeof parsed.deviceId === "string" ? parsed.deviceId : undefined,
      username: typeof parsed.username === "string" ? parsed.username : undefined,
      mode: parsed.mode === "vps" ? "vps" : parsed.mode === "local" ? "local" : undefined,
      routeMode: parsed.routeMode === "pinned" ? "pinned" : parsed.routeMode === "auto" ? "auto" : undefined,
    });
  }
  return null;
}

async function writePairedHostsStore(store: PairedHostsStoreV2): Promise<void> {
  if (store.hosts.length === 0) {
    await Promise.all([
      deleteStorageItem(MULTI_PAIRING_STORAGE_KEY),
      deleteStorageItem(LEGACY_PAIRING_STORAGE_KEY),
    ]);
    return;
  }
  await writeStorageItem(MULTI_PAIRING_STORAGE_KEY, JSON.stringify(store));
}

export async function listPairedHosts(): Promise<{
  activeHostId: string | null;
  hosts: PairedHostConfig[];
}> {
  const rawV2 = await readStorageItem(MULTI_PAIRING_STORAGE_KEY);
  if (rawV2) {
    try {
      const parsed = JSON.parse(rawV2) as Partial<PairedHostsStoreV2>;
      const hosts = Array.isArray(parsed.hosts)
        ? parsed.hosts.map(parseHostCandidate).filter((item): item is PairedHostConfig => item !== null)
        : [];
      const activeHostId =
        typeof parsed.activeHostId === "string" &&
        hosts.some((h) => getPairedHostKey(h) === parsed.activeHostId)
          ? parsed.activeHostId
          : hosts[0]
            ? getPairedHostKey(hosts[0])
            : null;
      return { activeHostId, hosts };
    } catch {
      // Fall through to legacy migration
    }
  }

  const rawLegacy = await readStorageItem(LEGACY_PAIRING_STORAGE_KEY);
  if (!rawLegacy) return { activeHostId: null, hosts: [] };
  try {
    const candidate = parseHostCandidate(JSON.parse(rawLegacy));
    if (!candidate) return { activeHostId: null, hosts: [] };
    const activeHostId = getPairedHostKey(candidate);
    await writePairedHostsStore({ version: 2, activeHostId, hosts: [candidate] });
    await deleteStorageItem(LEGACY_PAIRING_STORAGE_KEY);
    return { activeHostId, hosts: [candidate] };
  } catch {
    return { activeHostId: null, hosts: [] };
  }
}

export async function loadPairedHost(): Promise<PairedHostConfig | null> {
  const { activeHostId, hosts } = await listPairedHosts();
  if (hosts.length === 0) return null;
  return hosts.find((h) => getPairedHostKey(h) === activeHostId) ?? hosts[0] ?? null;
}

export async function savePairedHost(config: PairedHostConfig): Promise<PairedHostConfig> {
  const normalized = sanitizePairedHostConfig(config);
  const key = getPairedHostKey(normalized);
  const { hosts } = await listPairedHosts();
  const nextHosts = hosts.filter(
    (item) =>
      getPairedHostKey(item) !== key &&
      !(normalized.environmentId && item.environmentId === normalized.environmentId) &&
      item.url !== normalized.url,
  );
  nextHosts.unshift(normalized);
  await writePairedHostsStore({
    version: 2,
    activeHostId: key,
    hosts: nextHosts,
  });
  await deleteStorageItem(LEGACY_PAIRING_STORAGE_KEY);
  return normalized;
}

export async function switchActivePairedHost(hostId: string): Promise<PairedHostConfig | null> {
  const { hosts } = await listPairedHosts();
  const target = hosts.find((h) => getPairedHostKey(h) === hostId || h.url === hostId);
  if (!target) return null;
  const key = getPairedHostKey(target);
  await writePairedHostsStore({
    version: 2,
    activeHostId: key,
    hosts,
  });
  return target;
}

export async function removePairedHost(hostId: string): Promise<{
  activeHost: PairedHostConfig | null;
  hosts: PairedHostConfig[];
}> {
  const { activeHostId, hosts } = await listPairedHosts();
  const remaining = hosts.filter((h) => getPairedHostKey(h) !== hostId && h.url !== hostId);
  const nextActive = remaining.find((h) => getPairedHostKey(h) === activeHostId) ?? remaining[0] ?? null;
  await writePairedHostsStore({
    version: 2,
    activeHostId: nextActive ? getPairedHostKey(nextActive) : null,
    hosts: remaining,
  });
  return { activeHost: nextActive, hosts: remaining };
}

export async function clearPairedHost(): Promise<void> {
  await writePairedHostsStore({
    version: 2,
    activeHostId: null,
    hosts: [],
  });
}
