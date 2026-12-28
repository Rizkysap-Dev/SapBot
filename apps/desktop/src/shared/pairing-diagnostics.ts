import type { EnvironmentDescriptor } from "@sapbot/contracts";

export const DESKTOP_CLIENT_VERSION = "0.11.0";

export type RemoteTransportKind = "https" | "private-http" | "insecure-public-http" | "invalid";
export type RemoteAddressScope = "loopback" | "lan" | "vpn-cgnat" | "public" | "invalid";

export interface RemoteTransportAssessment {
  normalizedUrl: string | null;
  kind: RemoteTransportKind;
  scope: RemoteAddressScope;
  allowed: boolean;
}

export interface RemoteCompatibilityAssessment {
  environmentMatch: boolean;
  paused: boolean;
  versionCompatible: boolean;
  versionDrift: "none" | "patch" | "minor" | "major" | "unknown";
  clientVersion: string;
  hostVersion: string | null;
  versionWarningEn: string | null;
  versionWarningId: string | null;
}

export interface RemoteErrorDiagnosis {
  en: string;
  id: string;
  isRevokedOrUnauthorized: boolean;
  isPaused: boolean;
  isPendingApproval: boolean;
}

function parseIpv4Octets(host: string): [number, number, number, number] | null {
  const match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!match) return null;
  const octets = [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4])] as [
    number,
    number,
    number,
    number,
  ];
  if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null;
  }
  return octets;
}

export function classifyRemoteAddressScope(rawHostname: string): RemoteAddressScope {
  const clean = rawHostname
    .trim()
    .replace(/^\[|\]$/g, "")
    .toLowerCase();
  if (!clean) return "invalid";

  if (
    clean === "localhost" ||
    clean.endsWith(".localhost") ||
    clean === "::1" ||
    clean === "0:0:0:0:0:0:0:1"
  ) {
    return "loopback";
  }

  const ipv4 = parseIpv4Octets(clean);
  if (ipv4) {
    const [a, b] = ipv4;
    if (a === 127) return "loopback";
    if (
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254)
    ) {
      return "lan";
    }
    if (a === 100 && b >= 64 && b <= 127) {
      return "vpn-cgnat";
    }
    return "public";
  }

  if (clean.includes(":")) {
    if (/^f[cd][0-9a-f]{0,2}:/i.test(clean) || /^fe[89ab][0-9a-f]:/i.test(clean)) {
      return "lan";
    }
    return "public";
  }

  if (clean.endsWith(".ts.net")) {
    return "vpn-cgnat";
  }

  if (
    clean.endsWith(".local") ||
    clean.endsWith(".lan") ||
    clean.endsWith(".home.arpa") ||
    clean.endsWith(".internal") ||
    (!clean.includes(".") && /^[a-z0-9-]+$/i.test(clean))
  ) {
    return "lan";
  }

  return "public";
}

export function normalizeRemoteEndpointDraft(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
      parsed.hash = "";
      parsed.search = "";
      return parsed.toString().replace(/\/+$/, "");
    } catch {
      return "";
    }
  }

  const authorityPart = trimmed.split("/")[0] ?? trimmed;
  let hostCandidate = authorityPart;
  if (authorityPart.startsWith("[")) {
    const closeIdx = authorityPart.indexOf("]");
    hostCandidate = closeIdx >= 0 ? authorityPart.slice(1, closeIdx) : authorityPart;
  } else {
    const lastColon = authorityPart.lastIndexOf(":");
    if (lastColon > 0 && /^\d{1,5}$/.test(authorityPart.slice(lastColon + 1))) {
      hostCandidate = authorityPart.slice(0, lastColon);
    }
  }

  const scope = classifyRemoteAddressScope(hostCandidate);
  const scheme = scope === "loopback" || scope === "lan" || scope === "vpn-cgnat" ? "http" : "https";
  try {
    const parsed = new URL(`${scheme}://${trimmed}`);
    parsed.hash = "";
    parsed.search = "";
    return parsed.toString().replace(/\/+$/, "");
  } catch {
    return "";
  }
}

export function classifyRemoteEndpointTransport(rawUrl: string): RemoteTransportAssessment {
  const normalized = normalizeRemoteEndpointDraft(rawUrl);
  if (!normalized) {
    return {
      normalizedUrl: null,
      kind: "invalid",
      scope: "invalid",
      allowed: false,
    };
  }

  try {
    const parsed = new URL(normalized);
    const scope = classifyRemoteAddressScope(parsed.hostname);
    if (scope === "invalid") {
      return { normalizedUrl: null, kind: "invalid", scope: "invalid", allowed: false };
    }
    if (parsed.protocol === "https:") {
      return { normalizedUrl: normalized, kind: "https", scope, allowed: true };
    }
    if (parsed.protocol === "http:") {
      if (scope === "loopback" || scope === "lan" || scope === "vpn-cgnat") {
        return { normalizedUrl: normalized, kind: "private-http", scope, allowed: true };
      }
      return {
        normalizedUrl: normalized,
        kind: "insecure-public-http",
        scope: "public",
        allowed: false,
      };
    }
  } catch {
    // Fall through
  }

  return { normalizedUrl: null, kind: "invalid", scope: "invalid", allowed: false };
}

export function assertAllowedRemoteEndpoint(rawUrl: string): string {
  const check = classifyRemoteEndpointTransport(rawUrl);
  if (check.kind === "insecure-public-http") {
    throw new Error(
      `Unencrypted HTTP to public host "${rawUrl.trim()}" is blocked to protect credentials, tokens, and Admin PIN. Use https:// (reverse proxy / TLS tunnel) or a private LAN/VPN IP.`,
    );
  }
  if (!check.allowed || !check.normalizedUrl) {
    throw new Error(`Invalid server URL: ${rawUrl}`);
  }
  return check.normalizedUrl;
}

function parseSemverTuple(raw: string | null | undefined): [number, number, number] | null {
  if (!raw) return null;
  const match = raw.trim().match(/^v?(\d+)\.(\d+)\.(\d+)/i);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function assessRemoteHostCompatibility(
  descriptor: Partial<EnvironmentDescriptor> | null | undefined,
  options?: { clientVersion?: string; expectedEnvironmentId?: string },
): RemoteCompatibilityAssessment {
  const clientVersion = options?.clientVersion ?? DESKTOP_CLIENT_VERSION;
  const expectedEnv = options?.expectedEnvironmentId?.trim();
  const hostEnv = descriptor?.environmentId?.trim();
  const paused = Boolean(descriptor?.paused);
  const hostVersion =
    typeof descriptor?.version === "string" && descriptor.version.trim() ? descriptor.version.trim() : null;

  const environmentMatch = !expectedEnv || Boolean(hostEnv && hostEnv === expectedEnv);
  const clientTuple = parseSemverTuple(clientVersion);
  const hostTuple = parseSemverTuple(hostVersion);

  let versionDrift: RemoteCompatibilityAssessment["versionDrift"] = "unknown";
  let versionCompatible = true;

  if (clientTuple && hostTuple && hostVersion !== "0.0.0") {
    if (clientTuple[0] !== hostTuple[0]) {
      versionDrift = "major";
      versionCompatible = false;
    } else if (clientTuple[1] !== hostTuple[1]) {
      versionDrift = "minor";
      versionCompatible = clientTuple[0] > 0 && clientTuple[1] >= hostTuple[1];
    } else if (clientTuple[2] !== hostTuple[2]) {
      versionDrift = "patch";
      versionCompatible = true;
    } else {
      versionDrift = "none";
      versionCompatible = true;
    }
  }

  const versionWarningEn =
    !versionCompatible && hostVersion
      ? `Version mismatch: Desktop v${clientVersion} vs Server v${hostVersion}. Update both to keep features aligned.`
      : null;
  const versionWarningId =
    !versionCompatible && hostVersion
      ? `Perbedaan versi: Desktop v${clientVersion} vs Server v${hostVersion}. Perbarui keduanya agar fitur tetap selaras.`
      : null;

  return {
    environmentMatch,
    paused,
    versionCompatible,
    versionDrift,
    clientVersion,
    hostVersion,
    versionWarningEn,
    versionWarningId,
  };
}

export function diagnoseRemoteConnectionError(err: unknown): RemoteErrorDiagnosis {
  const raw = (err instanceof Error ? err.message : String(err ?? "")).trim();
  const lower = raw.toLowerCase();

  if (lower.includes("unencrypted http to public host")) {
    return {
      en: "Unencrypted http:// to a public address is blocked to protect your credentials, tokens, and Admin PIN. Switch to https:// or connect over a private LAN/VPN IP.",
      id: "Koneksi http:// tanpa enkripsi ke alamat publik diblokir demi melindungi password, token, dan PIN Admin Anda. Gunakan https:// atau alamat IP privat LAN/VPN.",
      isRevokedOrUnauthorized: false,
      isPaused: false,
      isPendingApproval: false,
    };
  }

  if (lower.includes("environment mismatch") || lower.includes("environment id mismatch")) {
    return {
      en: `Host Environment ID mismatch (${raw}). Verify the server URL or generate a fresh pairing link from the target server.`,
      id: `Environment ID server tidak cocok (${raw}). Periksa URL server atau salin ulang tautan pairing terbaru dari server tujuan.`,
      isRevokedOrUnauthorized: false,
      isPaused: false,
      isPendingApproval: false,
    };
  }

  if (lower.includes("paused")) {
    return {
      en: "Remote Bridge access is currently PAUSED on this host. Resume bridge access on the host first.",
      id: "Akses Remote Bridge pada server ini sedang DIJEDA (Paused). Aktifkan kembali akses bridge di server terlebih dahulu.",
      isRevokedOrUnauthorized: false,
      isPaused: true,
      isPendingApproval: false,
    };
  }

  if (lower.includes("bootstrap pairing token")) {
    return {
      en: "Initial Owner setup on a remote server requires the Bootstrap Pairing Token from server startup logs (or connect via Token / Pairing Link first).",
      id: "Pembuatan akun Owner pertama di server remote membutuhkan Bootstrap Pairing Token dari log startup server (atau hubungkan lewat tab Token / Tautan Pairing terlebih dahulu).",
      isRevokedOrUnauthorized: false,
      isPaused: false,
      isPendingApproval: false,
    };
  }

  if (lower.includes("invalid username or password")) {
    return {
      en: "Incorrect Owner username or password. Check your credentials and try again.",
      id: "Username atau password Owner salah. Periksa kembali kredensial Anda lalu coba lagi.",
      isRevokedOrUnauthorized: false,
      isPaused: false,
      isPendingApproval: false,
    };
  }

  if (lower.includes("pending approval") || lower.includes("waiting for approval")) {
    return {
      en: "This Mac session is pending approval. Approve this device from an active session on the server.",
      id: "Sesi Mac ini sedang menunggu persetujuan. Setujui perangkat ini melalui sesi yang sudah aktif di server.",
      isRevokedOrUnauthorized: false,
      isPaused: false,
      isPendingApproval: true,
    };
  }

  if (
    lower.includes("revoked") ||
    lower.includes("token rotated") ||
    lower.includes("unauthorized") ||
    lower.includes("invalid or expired") ||
    lower.includes("http 401")
  ) {
    return {
      en: "This Mac's session was revoked or its token expired/rotated on the server. Click 'Sign In Again' to re-authenticate.",
      id: "Sesi perangkat Mac ini telah dicabut atau tokennya sudah diganti/kadaluarsa di server. Klik 'Masuk Ulang' untuk autentikasi kembali.",
      isRevokedOrUnauthorized: true,
      isPaused: false,
      isPendingApproval: false,
    };
  }

  if (lower.includes("private lan") || lower.includes("network route")) {
    return {
      en: "Server rejected the connection because it only accepts private LAN/VPN traffic. Connect via VPN/LAN or configure SAPBOT_PUBLIC_URL on the server.",
      id: "Server menolak koneksi karena hanya menerima jaringan privat LAN/VPN. Hubungkan lewat VPN/LAN atau atur SAPBOT_PUBLIC_URL di server.",
      isRevokedOrUnauthorized: false,
      isPaused: false,
      isPendingApproval: false,
    };
  }

  if (lower.includes("too many") || lower.includes("locked") || lower.includes("http 429")) {
    return {
      en: `Rate limit active (${raw}). Wait briefly before retrying.`,
      id: `Batas percobaan aktif (${raw}). Tunggu sebentar sebelum mencoba kembali.`,
      isRevokedOrUnauthorized: false,
      isPaused: false,
      isPendingApproval: false,
    };
  }

  if (lower.includes("timed out") || lower.includes("timeout") || lower.includes("aborterror")) {
    return {
      en: "Server connection timed out. Check that SapBot server is running, firewall/reverse proxy ports are open, and your network/VPN is connected.",
      id: "Koneksi ke server habis waktu (timeout). Pastikan layanan SapBot di server berjalan, port firewall/reverse proxy terbuka, dan jaringan/VPN aktif.",
      isRevokedOrUnauthorized: false,
      isPaused: false,
      isPendingApproval: false,
    };
  }

  if (
    lower.includes("fetch failed") ||
    lower.includes("network request failed") ||
    lower.includes("econnrefused") ||
    lower.includes("enotfound") ||
    lower.includes("unreachable") ||
    lower.includes("cannot reach")
  ) {
    return {
      en: `Cannot reach SapBot server (${raw}). Check the URL, DNS/TLS certificate, or VPN tunnel.`,
      id: `Server SapBot tidak dapat dijangkau (${raw}). Periksa URL, sertifikat DNS/TLS, atau koneksi VPN Anda.`,
      isRevokedOrUnauthorized: false,
      isPaused: false,
      isPendingApproval: false,
    };
  }

  if (lower.includes("not a valid sapbot") || lower.includes("http 404")) {
    return {
      en: "Host responded, but SapBot bridge API was not found (HTTP 404 / invalid descriptor). Verify the base URL.",
      id: "Host merespons, tetapi API bridge SapBot tidak ditemukan (HTTP 404 / descriptor tidak valid). Periksa kembali URL dasar server.",
      isRevokedOrUnauthorized: false,
      isPaused: false,
      isPendingApproval: false,
    };
  }

  return {
    en: raw || "Failed to connect to remote SapBot server.",
    id: raw || "Gagal terhubung ke server SapBot remote.",
    isRevokedOrUnauthorized: false,
    isPaused: false,
    isPendingApproval: false,
  };
}
