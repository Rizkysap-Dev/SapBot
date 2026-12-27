import type { EnvironmentDescriptor } from "@sapbot/contracts";
import type { AppLanguage } from "./i18n";
import { normalizeRouteUrl } from "./pairing";

export const MOBILE_CLIENT_VERSION = "0.10.0";

export type EndpointTransportKind = "https" | "private-http" | "insecure-public-http" | "invalid";
export type EndpointAddressScope = "loopback" | "lan" | "vpn-cgnat" | "public" | "invalid";

export interface EndpointTransportAssessment {
  normalizedUrl: string | null;
  kind: EndpointTransportKind;
  scope: EndpointAddressScope;
  allowed: boolean;
  requiresIosAtsTlsWarning: boolean;
}

export interface HostCompatibilityAssessment {
  environmentMatch: boolean;
  paused: boolean;
  versionCompatible: boolean;
  versionDrift: "none" | "patch" | "minor" | "major" | "unknown";
  clientVersion: string;
  hostVersion: string | null;
  warningMessage: string | null;
  blockingError: string | null;
}

export interface PairingFailureDiagnosis {
  message: string;
  suggestedAuthMode?: "login" | "setup";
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

export function classifyHostAddressScope(rawHostname: string): EndpointAddressScope {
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

export function normalizeEndpointDraft(raw: string): string {
  const clean = raw.trim();
  if (!clean) return "";
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(clean)) {
    return normalizeRouteUrl(clean) ?? clean.replace(/\/+$/, "");
  }

  const authorityPart = clean.split("/")[0] ?? clean;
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

  const scope = classifyHostAddressScope(hostCandidate);
  const defaultScheme = scope === "loopback" || scope === "lan" || scope === "vpn-cgnat" ? "http" : "https";
  const withScheme = `${defaultScheme}://${clean}`;
  return normalizeRouteUrl(withScheme) ?? withScheme.replace(/\/+$/, "");
}

export function classifyEndpointTransport(rawUrl: string): EndpointTransportAssessment {
  const normalized = normalizeRouteUrl(rawUrl);
  if (!normalized) {
    return {
      normalizedUrl: null,
      kind: "invalid",
      scope: "invalid",
      allowed: false,
      requiresIosAtsTlsWarning: false,
    };
  }

  try {
    const parsed = new URL(normalized);
    const scope = classifyHostAddressScope(parsed.hostname);
    if (scope === "invalid") {
      return {
        normalizedUrl: null,
        kind: "invalid",
        scope: "invalid",
        allowed: false,
        requiresIosAtsTlsWarning: false,
      };
    }

    if (parsed.protocol === "https:") {
      return {
        normalizedUrl: normalized,
        kind: "https",
        scope,
        allowed: true,
        requiresIosAtsTlsWarning: false,
      };
    }

    if (parsed.protocol === "http:") {
      if (scope === "loopback" || scope === "lan" || scope === "vpn-cgnat") {
        return {
          normalizedUrl: normalized,
          kind: "private-http",
          scope,
          allowed: true,
          requiresIosAtsTlsWarning: scope === "vpn-cgnat",
        };
      }
      return {
        normalizedUrl: normalized,
        kind: "insecure-public-http",
        scope: "public",
        allowed: false,
        requiresIosAtsTlsWarning: false,
      };
    }
  } catch {
    // Fall through to invalid
  }

  return {
    normalizedUrl: null,
    kind: "invalid",
    scope: "invalid",
    allowed: false,
    requiresIosAtsTlsWarning: false,
  };
}

export function assertAllowedEndpointTransport(rawUrl: string, lang: AppLanguage = "id"): string {
  const check = classifyEndpointTransport(rawUrl);
  if (check.kind === "insecure-public-http") {
    throw new Error(
      lang === "en"
        ? "Unencrypted HTTP to a public host is blocked to protect your credentials and tokens. Use https:// (reverse proxy or TLS tunnel) or connect via a private LAN/VPN IP."
        : "HTTP tanpa enkripsi ke host publik diblokir demi melindungi password, token, dan PIN Anda. Gunakan https:// (reverse proxy / tunnel TLS) atau alamat IP privat LAN/VPN.",
    );
  }
  if (!check.allowed || !check.normalizedUrl) {
    throw new Error(
      lang === "en"
        ? "Invalid host URL. Use https://your-domain.com or a private LAN/VPN http:// address."
        : "URL host tidak valid. Gunakan https://domain-anda.com atau alamat http:// jaringan privat LAN/VPN.",
    );
  }
  return check.normalizedUrl;
}

export function getTransportSecurityNotice(
  rawUrls: string[],
  platformOs: string,
  lang: AppLanguage,
): { tone: "error" | "warning"; message: string } | null {
  let hasIosVpnCleartext = false;
  for (const raw of rawUrls) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const normalized = normalizeEndpointDraft(trimmed);
    if (!normalized) continue;
    const assessment = classifyEndpointTransport(normalized);
    if (assessment.kind === "insecure-public-http") {
      return {
        tone: "error",
        message:
          lang === "en"
            ? "Security block: Unencrypted http:// to a public address is not allowed. Switch to https:// or use a private LAN/VPN address."
            : "Blokir keamanan: http:// tanpa enkripsi ke alamat publik tidak diizinkan. Ubah ke https:// atau gunakan alamat privat LAN/VPN.",
      };
    }
    if (platformOs === "ios" && assessment.requiresIosAtsTlsWarning) {
      hasIosVpnCleartext = true;
    }
  }

  if (hasIosVpnCleartext) {
    return {
      tone: "warning",
      message:
        lang === "en"
          ? "iOS Note: App Transport Security may block unencrypted http:// on VPN/CGNAT addresses (100.64.x.x). Prefer https:// via TLS tunnel/reverse proxy or local Wi-Fi LAN."
          : "Catatan iOS: App Transport Security dapat memblokir http:// tanpa enkripsi pada alamat VPN/CGNAT (100.64.x.x). Disarankan memakai https:// lewat tunnel TLS/reverse proxy atau Wi-Fi LAN lokal.",
    };
  }

  return null;
}

function parseSemverTuple(raw: string | null | undefined): [number, number, number] | null {
  if (!raw) return null;
  const match = raw.trim().match(/^v?(\d+)\.(\d+)\.(\d+)/i);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function assessHostCompatibility(
  descriptor: Partial<EnvironmentDescriptor> | null | undefined,
  options?: {
    clientVersion?: string;
    expectedEnvironmentId?: string;
    lang?: AppLanguage;
  },
): HostCompatibilityAssessment {
  const clientVersion = options?.clientVersion ?? MOBILE_CLIENT_VERSION;
  const lang = options?.lang ?? "id";
  const expectedEnv = options?.expectedEnvironmentId?.trim();
  const hostEnv = descriptor?.environmentId?.trim();
  const paused = Boolean(descriptor?.paused);
  const hostVersion =
    typeof descriptor?.version === "string" && descriptor.version.trim() ? descriptor.version.trim() : null;

  if (expectedEnv && (!hostEnv || hostEnv !== expectedEnv)) {
    return {
      environmentMatch: false,
      paused,
      versionCompatible: false,
      versionDrift: "unknown",
      clientVersion,
      hostVersion,
      warningMessage: null,
      blockingError:
        lang === "en"
          ? `Host Environment ID mismatch (expected ${expectedEnv}, got ${hostEnv ?? "unknown"}). Verify the URL or scan a fresh pairing QR code.`
          : `Environment ID host tidak cocok (diharapkan ${expectedEnv}, diterima ${hostEnv ?? "tidak diketahui"}). Periksa kembali URL atau pindai ulang QR pairing terbaru.`,
    };
  }

  const clientTuple = parseSemverTuple(clientVersion);
  const hostTuple = parseSemverTuple(hostVersion);
  let versionDrift: HostCompatibilityAssessment["versionDrift"] = "unknown";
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

  const warnings: string[] = [];
  if (paused) {
    warnings.push(
      lang === "en"
        ? "Remote Bridge access is currently PAUSED on this host. Resume it from Server Settings → Security & Access or Hosted Web Console."
        : "Akses Bridge di host ini sedang DIJEDA (Paused). Aktifkan kembali dari Setelan Server → Keamanan & Akses atau Konsol Web.",
    );
  }
  if (!versionCompatible && hostVersion) {
    warnings.push(
      lang === "en"
        ? `Version difference: mobile app v${clientVersion} vs host v${hostVersion}. Update both sides if any feature behaves unexpectedly.`
        : `Perbedaan versi terdeteksi: aplikasi v${clientVersion} vs host v${hostVersion}. Perbarui keduanya bila ada fitur yang belum selaras.`,
    );
  }

  return {
    environmentMatch: true,
    paused,
    versionCompatible,
    versionDrift,
    clientVersion,
    hostVersion,
    warningMessage: warnings.length > 0 ? warnings.join(" ") : null,
    blockingError: null,
  };
}

export function diagnosePairingFailure(err: unknown, lang: AppLanguage = "id"): PairingFailureDiagnosis {
  const raw = (err instanceof Error ? err.message : String(err ?? "")).trim();
  const lower = raw.toLowerCase();

  if (
    lower.includes("unencrypted http to a public host") ||
    lower.includes("http tanpa enkripsi ke host publik") ||
    lower.includes("insecure-public-http")
  ) {
    return {
      message:
        lang === "en"
          ? "Unencrypted HTTP to a public host is blocked. Switch the server URL to https:// or connect over a private LAN/VPN address."
          : "HTTP tanpa enkripsi ke host publik diblokir. Ubah URL server ke https:// atau hubungkan lewat alamat privat LAN/VPN.",
      isRevokedOrUnauthorized: false,
      isPaused: false,
      isPendingApproval: false,
    };
  }

  if (
    lower.includes("environment mismatch") ||
    lower.includes("environment id mismatch") ||
    lower.includes("environment id host tidak cocok")
  ) {
    return {
      message:
        lang === "en"
          ? "The server at this address belongs to a different SapBot Environment ID. Check the host URL or scan a new QR code from the intended host."
          : "Server pada alamat ini memiliki Environment ID SapBot yang berbeda. Periksa URL host atau pindai ulang kode QR dari host yang benar.",
      isRevokedOrUnauthorized: false,
      isPaused: false,
      isPendingApproval: false,
    };
  }

  if (lower.includes("paused") || lower.includes("dijeda")) {
    return {
      message:
        lang === "en"
          ? "Remote Bridge access is currently paused on the host. Tap Resume Bridge below, or resume it from Server Settings → Security & Access."
          : "Akses Bridge pada host sedang dijeda (Paused). Ketuk Lanjutkan Bridge di bawah, atau aktifkan dari Setelan Server → Keamanan & Akses.",
      isRevokedOrUnauthorized: false,
      isPaused: true,
      isPendingApproval: false,
    };
  }

  if (lower.includes("owner account is already configured")) {
    return {
      message:
        lang === "en"
          ? "An Owner account already exists on this server. Switch mode to 'Sign In' and enter your Owner credentials."
          : "Akun Owner sudah terdaftar di server ini. Pindahkan mode ke 'Login' lalu masuk dengan username & password Owner Anda.",
      suggestedAuthMode: "login",
      isRevokedOrUnauthorized: false,
      isPaused: false,
      isPendingApproval: false,
    };
  }

  if (lower.includes("owner account is not configured yet")) {
    return {
      message:
        lang === "en"
          ? "This server does not have an Owner account yet. Switch mode to 'Initial Setup' to create the Owner account."
          : "Server ini belum memiliki akun Owner. Pindahkan mode ke 'Setup Awal' untuk membuat akun Owner pertama.",
      suggestedAuthMode: "setup",
      isRevokedOrUnauthorized: false,
      isPaused: false,
      isPendingApproval: false,
    };
  }

  if (lower.includes("bootstrap pairing token")) {
    return {
      message:
        lang === "en"
          ? 'Initial remote setup requires the Bootstrap Pairing Token. Run "sapbot-server --print-pairing" on your VPS host, or pair via Token / Pairing Link first.'
          : 'Setup awal jarak jauh membutuhkan Bootstrap Pairing Token. Jalankan "sapbot-server --print-pairing" di VPS Anda, atau tautkan lewat Token / Tautan Pairing terlebih dahulu.',
      suggestedAuthMode: "setup",
      isRevokedOrUnauthorized: false,
      isPaused: false,
      isPendingApproval: false,
    };
  }

  if (lower.includes("invalid username or password")) {
    return {
      message:
        lang === "en"
          ? "Incorrect Owner username or password. Double-check your credentials and try again."
          : "Username atau password Owner tidak sesuai. Periksa kembali kredensial Anda lalu coba lagi.",
      isRevokedOrUnauthorized: false,
      isPaused: false,
      isPendingApproval: false,
    };
  }

  if (
    lower.includes("pending approval") ||
    lower.includes("waiting for approval") ||
    lower.includes("menunggu persetujuan")
  ) {
    return {
      message:
        lang === "en"
          ? "This device session is waiting for approval. Open an already-active SapBot Desktop or Mobile session to approve this device."
          : "Sesi perangkat ini sedang menunggu persetujuan. Buka sesi SapBot Desktop atau Mobile yang sudah aktif untuk menyetujui perangkat ini.",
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
    lower.includes("sesi atau token perangkat tidak valid") ||
    lower.includes("http 401")
  ) {
    return {
      message:
        lang === "en"
          ? "Device access was revoked or the session token expired/rotated. Please sign in or pair this device again."
          : "Akses perangkat ini telah dicabut atau token sesi sudah diganti/kadaluarsa. Silakan masuk atau tautkan ulang perangkat ini.",
      isRevokedOrUnauthorized: true,
      isPaused: false,
      isPendingApproval: false,
    };
  }

  if (lower.includes("private lan") || lower.includes("network route") || lower.includes("direct-all")) {
    return {
      message:
        lang === "en"
          ? "Host rejected the connection because it only allows private LAN/VPN clients. Connect via LAN/VPN or enable public/direct route on the host."
          : "Host menolak koneksi karena hanya mengizinkan jaringan privat LAN/VPN. Hubungkan lewat Wi-Fi LAN/VPN atau aktifkan rute publik pada host.",
      isRevokedOrUnauthorized: false,
      isPaused: false,
      isPendingApproval: false,
    };
  }

  if (lower.includes("too many") || lower.includes("locked") || lower.includes("http 429")) {
    return {
      message:
        lang === "en"
          ? `Too many attempts (${raw}). Wait a moment before trying again.`
          : `Terlalu banyak percobaan gagal (${raw}). Tunggu sebentar sebelum mencoba kembali.`,
      isRevokedOrUnauthorized: false,
      isPaused: false,
      isPendingApproval: false,
    };
  }

  if (
    lower.includes("timeout") ||
    lower.includes("timed out") ||
    lower.includes("habis waktu") ||
    lower.includes("aborterror")
  ) {
    return {
      message:
        lang === "en"
          ? "Connection timed out. Verify the host is running, port/reverse proxy is reachable, and your Wi-Fi or VPN route is active."
          : "Koneksi ke host habis waktu (timeout). Pastikan host SapBot menyala, port/reverse proxy terbuka, dan jaringan Wi-Fi atau VPN Anda aktif.",
      isRevokedOrUnauthorized: false,
      isPaused: false,
      isPendingApproval: false,
    };
  }

  if (
    lower.includes("network request failed") ||
    lower.includes("fetch failed") ||
    lower.includes("failed to fetch") ||
    lower.includes("econnrefused") ||
    lower.includes("enotfound") ||
    lower.includes("unreachable")
  ) {
    return {
      message:
        lang === "en"
          ? "Cannot reach SapBot host at this URL. Check the domain/IP, port, HTTPS certificate, or LAN/VPN connection."
          : "Host SapBot tidak dapat dijangkau pada URL ini. Periksa alamat domain/IP, port, sertifikat HTTPS, atau koneksi LAN/VPN Anda.",
      isRevokedOrUnauthorized: false,
      isPaused: false,
      isPendingApproval: false,
    };
  }

  if (lower.includes("http 404") || lower.includes("not a valid sapbot")) {
    return {
      message:
        lang === "en"
          ? "Connected to server, but SapBot bridge endpoints were not found (HTTP 404). Check the base URL and reverse proxy path."
          : "Server merespons, tetapi endpoint bridge SapBot tidak ditemukan (HTTP 404). Periksa kembali URL dasar dan konfigurasi reverse proxy.",
      isRevokedOrUnauthorized: false,
      isPaused: false,
      isPendingApproval: false,
    };
  }

  return {
    message: raw || (lang === "en" ? "Unable to connect to SapBot host." : "Gagal terhubung ke host SapBot."),
    isRevokedOrUnauthorized: false,
    isPaused: false,
    isPendingApproval: false,
  };
}
