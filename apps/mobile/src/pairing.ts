import { deleteStorageItem, readStorageItem, readStorageItemStrict, writeStorageItem } from "./storage";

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

interface PairedHostsIndexEntryV3 {
  id: string;
  storageKey: string;
}

interface PairedHostsIndexV3 {
  version: 3;
  activeHostId: string | null;
  entries: PairedHostsIndexEntryV3[];
}

const LEGACY_PAIRING_STORAGE_KEY = "sapbot.paired_host.v1";
const MULTI_PAIRING_STORAGE_KEY = "sapbot.paired_hosts.v2";
const PAIRING_INDEX_STORAGE_KEY = "sapbot.paired_hosts_index.v3";
const PAIRING_HOST_STORAGE_PREFIX = "sapbot.paired_host.";

function hashHostStorageSuffix(hostId: string): string {
  // Deterministic 64-bit dual FNV-1a hex suffix; SecureStore allows only [A-Za-z0-9._-].
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < hostId.length; i += 1) {
    const code = hostId.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= code + i;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}`;
}

export function getPairedHostStorageKey(hostId: string): string {
  return `${PAIRING_HOST_STORAGE_PREFIX}${hashHostStorageSuffix(hostId)}`;
}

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

async function readExistingIndex(strict = false): Promise<PairedHostsIndexV3 | null> {
  const rawIndex = strict
    ? await readStorageItemStrict(PAIRING_INDEX_STORAGE_KEY)
    : await readStorageItem(PAIRING_INDEX_STORAGE_KEY);
  if (!rawIndex) return null;
  try {
    const parsed = JSON.parse(rawIndex) as Partial<PairedHostsIndexV3>;
    const entries = Array.isArray(parsed.entries)
      ? parsed.entries.filter(
          (item): item is PairedHostsIndexEntryV3 =>
            Boolean(item) &&
            typeof item.id === "string" &&
            item.id.length > 0 &&
            typeof item.storageKey === "string" &&
            item.storageKey.startsWith(PAIRING_HOST_STORAGE_PREFIX),
        )
      : [];
    return {
      version: 3,
      activeHostId: typeof parsed.activeHostId === "string" ? parsed.activeHostId : null,
      entries,
    };
  } catch {
    return null;
  }
}

async function writePairedHostsStore(store: {
  activeHostId: string | null;
  hosts: PairedHostConfig[];
}): Promise<void> {
  const prevIndex = await readExistingIndex();
  const prevStorageKeys = new Set(prevIndex?.entries.map((entry) => entry.storageKey) ?? []);

  if (store.hosts.length === 0) {
    await Promise.all([
      deleteStorageItem(PAIRING_INDEX_STORAGE_KEY),
      deleteStorageItem(MULTI_PAIRING_STORAGE_KEY),
      deleteStorageItem(LEGACY_PAIRING_STORAGE_KEY),
      ...Array.from(prevStorageKeys, (storageKey) => deleteStorageItem(storageKey)),
    ]);
    return;
  }

  const sanitizedHosts = store.hosts.map(sanitizePairedHostConfig);
  const usedStorageKeys = new Set<string>();
  const entries: PairedHostsIndexEntryV3[] = [];
  const hostWrites: Array<Promise<void>> = [];

  for (const host of sanitizedHosts) {
    const id = getPairedHostKey(host);
    const baseKey = getPairedHostStorageKey(id);
    let storageKey = baseKey;
    let suffix = 1;
    while (usedStorageKeys.has(storageKey)) {
      storageKey = `${baseKey}.${suffix}`;
      suffix += 1;
    }
    usedStorageKeys.add(storageKey);
    entries.push({ id, storageKey });
    hostWrites.push(writeStorageItem(storageKey, JSON.stringify(host)));
  }

  const firstHost = sanitizedHosts[0];
  const validActiveId =
    store.activeHostId && sanitizedHosts.some((h) => getPairedHostKey(h) === store.activeHostId)
      ? store.activeHostId
      : firstHost
        ? getPairedHostKey(firstHost)
        : null;

  const nextIndex: PairedHostsIndexV3 = {
    version: 3,
    activeHostId: validActiveId,
    entries,
  };

  const staleDeletes = Array.from(prevStorageKeys)
    .filter((key) => !usedStorageKeys.has(key))
    .map((key) => deleteStorageItem(key));

  await Promise.all([
    ...hostWrites,
    writeStorageItem(PAIRING_INDEX_STORAGE_KEY, JSON.stringify(nextIndex)),
    deleteStorageItem(MULTI_PAIRING_STORAGE_KEY),
    deleteStorageItem(LEGACY_PAIRING_STORAGE_KEY),
    ...staleDeletes,
  ]);
}

export async function listPairedHosts(options?: { strict?: boolean }): Promise<{
  activeHostId: string | null;
  hosts: PairedHostConfig[];
}> {
  const strict = Boolean(options?.strict);
  const index = await readExistingIndex(strict);
  if (index) {
    const rawItems = await Promise.all(
      index.entries.map((entry) =>
        strict ? readStorageItemStrict(entry.storageKey) : readStorageItem(entry.storageKey),
      ),
    );
    const hosts = rawItems
      .map((raw) => {
        if (!raw) return null;
        try {
          return parseHostCandidate(JSON.parse(raw));
        } catch {
          return null;
        }
      })
      .filter((item): item is PairedHostConfig => item !== null);
    const activeHostId =
      index.activeHostId && hosts.some((h) => getPairedHostKey(h) === index.activeHostId)
        ? index.activeHostId
        : hosts[0]
          ? getPairedHostKey(hosts[0])
          : null;
    return { activeHostId, hosts };
  }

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
      await writePairedHostsStore({ activeHostId, hosts });
      return { activeHostId, hosts };
    } catch {
      // Fall through to legacy v1 migration
    }
  }

  const rawLegacy = await readStorageItem(LEGACY_PAIRING_STORAGE_KEY);
  if (!rawLegacy) return { activeHostId: null, hosts: [] };
  try {
    const candidate = parseHostCandidate(JSON.parse(rawLegacy));
    if (!candidate) return { activeHostId: null, hosts: [] };
    const activeHostId = getPairedHostKey(candidate);
    await writePairedHostsStore({ activeHostId, hosts: [candidate] });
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
  const { hosts } = await listPairedHosts({ strict: true });
  const nextHosts = hosts.filter(
    (item) =>
      getPairedHostKey(item) !== key &&
      !(normalized.environmentId && item.environmentId === normalized.environmentId) &&
      item.url !== normalized.url,
  );
  nextHosts.unshift(normalized);
  await writePairedHostsStore({
    activeHostId: key,
    hosts: nextHosts,
  });
  return normalized;
}

export async function switchActivePairedHost(hostId: string): Promise<PairedHostConfig | null> {
  const { hosts } = await listPairedHosts({ strict: true });
  const target = hosts.find((h) => getPairedHostKey(h) === hostId || h.url === hostId);
  if (!target) return null;
  const key = getPairedHostKey(target);
  await writePairedHostsStore({
    activeHostId: key,
    hosts,
  });
  return target;
}

export async function removePairedHost(hostId: string): Promise<{
  activeHost: PairedHostConfig | null;
  hosts: PairedHostConfig[];
}> {
  const { activeHostId, hosts } = await listPairedHosts({ strict: true });
  const remaining = hosts.filter((h) => getPairedHostKey(h) !== hostId && h.url !== hostId);
  const nextActive = remaining.find((h) => getPairedHostKey(h) === activeHostId) ?? remaining[0] ?? null;
  await writePairedHostsStore({
    activeHostId: nextActive ? getPairedHostKey(nextActive) : null,
    hosts: remaining,
  });
  return { activeHost: nextActive, hosts: remaining };
}

export async function clearPairedHost(): Promise<void> {
  await writePairedHostsStore({
    activeHostId: null,
    hosts: [],
  });
}
