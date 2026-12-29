import { createHash, randomBytes, scrypt, scryptSync, timingSafeEqual } from "node:crypto";
import { existsSync, realpathSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { buildPairingUrl } from "@sapbot/contracts";
import { z } from "zod";
import type { SapBotOrchestrator } from "../runtime/orchestrator.js";
import {
  assertAuthorizedChannelAttachmentPaths,
  expandHome,
  isProtectedInternalPath,
  isProtectedSapBotSystemFile,
  isWithinDir,
  realOrResolved,
} from "../tools/tool-security.js";

export const BRIDGE_TOKEN_KEY = "bridge_auth_token";
export const BRIDGE_PAUSED_KEY = "bridge_paused";
export const BRIDGE_ADMIN_PIN_HASH_KEY = "bridge_admin_pin_hash";
export const BRIDGE_REQUIRE_DEVICE_APPROVAL_KEY = "bridge_require_device_approval";
export const ADMIN_PIN_MIN_LENGTH = 4;
export const ADMIN_PIN_MAX_LENGTH = 32;
export const ADMIN_PIN_NUMERIC_LENGTH = 6;
export const ADMIN_PIN_NUMERIC_REGEX = /^\d{6}$/;
export const MAX_BODY_BYTES = 1_048_576;

/** Check whether a new or updated Security PIN matches the standard 6-digit numeric format. */
export function isValidSixDigitPin(pin: string): boolean {
  return ADMIN_PIN_NUMERIC_REGEX.test(pin.trim());
}

export const JsonRecordSchema = z.record(z.string(), z.unknown());

/** Compute SHA-256 digest of a UTF-8 string for constant-time comparison. */
export function sha256(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/** Constant-time string equality check using SHA-256 digests. */
export function tokensEqual(a: string, b: string): boolean {
  return timingSafeEqual(sha256(a), sha256(b));
}

/** Hash a Remote Admin PIN with a random per-PIN salt using scrypt. */
export function hashAdminPin(pin: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(pin, salt, 32).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

const deriveAdminPin = promisify(scrypt);

/** Verify a candidate Remote Admin PIN against a stored scrypt hash. */
export async function verifyStoredAdminPin(pin: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = (await deriveAdminPin(pin, salt, 32)) as Buffer;
    const expected = Buffer.from(expectedHex, "hex");
    if (derived.length !== expected.length) return false;
    return timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

/** Decode and validate a URL path parameter, rejecting missing, malformed, or NUL-containing values. */
export function decodeRouteParam(raw: string | undefined, label = "route parameter"): string {
  if (!raw) {
    throw new Error(`Missing ${label}`);
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    throw new Error(`Malformed ${label}`);
  }
  if (decoded.includes("\0")) {
    throw new Error(`Invalid ${label}`);
  }
  return decoded;
}

/** Compare two readonly string arrays for exact element-wise equality. */
export function stringArraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/** Validate that a hosted site directory resides within authorized workspaces and avoids sensitive host paths. */
export function isSafeHostedSitePath(
  candidatePath: string,
  baseRoot: string,
  sharedRoot: string,
  agentWorkspaces: string[],
): boolean {
  const trimmed = candidatePath.trim();
  if (!trimmed) return false;
  const expanded = expandHome(trimmed);
  let canonical: string;
  try {
    canonical = realOrResolved(expanded);
  } catch {
    return false;
  }
  const home = realOrResolved(os.homedir());
  const blockedExactAndParents = [
    "/",
    home,
    path.join(home, ".ssh"),
    path.join(home, ".gnupg"),
    path.join(home, ".aws"),
    path.join(home, ".sapbot"),
  ];
  for (const blocked of blockedExactAndParents) {
    const normBlocked = realOrResolved(blocked);
    if (canonical === normBlocked) {
      return false;
    }
    if (blocked !== "/" && blocked !== home && isWithinDir(canonical, normBlocked)) {
      return false;
    }
  }
  const systemPrefixes = [
    "/etc",
    "/private/etc",
    "/System",
    "/usr",
    "/bin",
    "/sbin",
    "/var/root",
    "/var/db",
    "/var/log",
    "/var/run",
    "/var/spool",
    "/var/backups",
    "/var/mail",
    "/var/audit",
    "/var/at",
    "/private/var/root",
    "/private/var/db",
    "/private/var/log",
    "/private/var/run",
    "/private/var/spool",
    "/private/var/backups",
    "/private/var/mail",
    "/private/var/audit",
    "/private/var/at",
  ];
  for (const sysDir of systemPrefixes) {
    if (isWithinDir(canonical, sysDir)) {
      return false;
    }
  }
  if (isProtectedInternalPath(canonical, sharedRoot)) {
    return false;
  }
  const allowedRoots = [baseRoot, sharedRoot, ...agentWorkspaces.filter((w) => w.trim())].filter(
    (r) => r.trim().length > 0,
  );
  const isInsideAllowedRoot = allowedRoots.some((root) => isWithinDir(canonical, root));
  if (!isInsideAllowedRoot) {
    return false;
  }
  if (
    (isWithinDir(canonical, "/var") || isWithinDir(canonical, "/private/var")) &&
    !isWithinDir(canonical, realOrResolved(os.tmpdir()))
  ) {
    return false;
  }
  return true;
}

/** Collect candidate HTTP URLs for LAN/Tailscale/loopback bridge reachability. */
export function collectCandidateUrls(port: number): string[] {
  const interfaces = os.networkInterfaces();
  const tailscaleIps: string[] = [];
  const lanIps: string[] = [];

  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const addr of entries) {
      if (addr.family !== "IPv4" || addr.internal) continue;
      if (addr.address.startsWith("100.")) {
        tailscaleIps.push(addr.address);
      } else {
        lanIps.push(addr.address);
      }
    }
  }

  const orderedIps = [...tailscaleIps, ...lanIps, "127.0.0.1"];
  const uniqueIps = Array.from(new Set(orderedIps));
  return uniqueIps.map((ip) => `http://${ip}:${port}`);
}

/** Read a request body into a Buffer with a maximum byte limit. */
export async function readBinaryBody(req: IncomingMessage, maxBytes = MAX_BODY_BYTES): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;

    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error("Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on("end", () => {
      resolve(Buffer.concat(chunks));
    });

    req.on("error", reject);
  });
}

/** Read a request body as UTF-8 text with a maximum byte limit. */
export async function readRawBody(req: IncomingMessage, maxBytes = MAX_BODY_BYTES): Promise<string> {
  return (await readBinaryBody(req, maxBytes)).toString("utf8");
}

/** Read and parse a JSON request body (returning `{}` when empty). */
export async function readJsonBody(req: IncomingMessage, maxBytes = MAX_BODY_BYTES): Promise<unknown> {
  const raw = (await readRawBody(req, maxBytes)).trim();
  if (!raw) {
    return {};
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error("Invalid JSON request body");
  }
}

const BRIDGE_MEDIA_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".bmp",
  ".avif",
  ".svg",
  ".mp4",
  ".webm",
  ".mov",
  ".m4v",
  ".mkv",
  ".mp3",
  ".wav",
  ".ogg",
  ".m4a",
  ".aac",
  ".flac",
  ".pdf",
  ".txt",
  ".md",
  ".markdown",
  ".mdx",
  ".csv",
]);

const BLOCKED_ATTACHMENT_DOWNLOAD_EXTENSIONS = new Set([
  ".html",
  ".htm",
  ".xhtml",
  ".mhtml",
  ".svg",
  ".svgz",
  ".swf",
]);

function isBlockedMediaFilenameOrExt(filePath: string, options?: { allowDownloads?: boolean }): boolean {
  const cleaned = filePath.trim().replace(/[. ]+$/, "");
  const ext = path.extname(cleaned).toLowerCase();
  const lowerBase = path.basename(cleaned).toLowerCase();
  if (
    lowerBase === ".env" ||
    lowerBase.startsWith(".env.") ||
    lowerBase === ".vault-key" ||
    lowerBase.includes(".vault-key") ||
    lowerBase.endsWith(".db") ||
    lowerBase.includes(".db-") ||
    lowerBase.endsWith(".sqlite") ||
    lowerBase.includes(".sqlite-")
  ) {
    return true;
  }
  if (options?.allowDownloads) {
    return BLOCKED_ATTACHMENT_DOWNLOAD_EXTENSIONS.has(ext);
  }
  return !BRIDGE_MEDIA_EXTENSIONS.has(ext);
}

/** Resolve a requested media/attachment path only if it has an allowed extension and sits inside authorized roots. */
export function resolveSafeBridgeMediaPath(
  candidatePath: string,
  extraRoots: string[] = [],
  sharedRoot?: string,
  includeHostUserMediaDirs = true,
  options?: { allowDownloads?: boolean },
): string | null {
  if (!candidatePath.trim() || candidatePath.includes("\0")) return null;
  if (isBlockedMediaFilenameOrExt(candidatePath, options)) {
    return null;
  }
  const allowedRoots = [
    ...extraRoots,
    ...(includeHostUserMediaDirs
      ? [
          path.join(os.homedir(), "SapBot"),
          path.join(os.homedir(), "Downloads"),
          path.join(os.homedir(), "Pictures"),
          path.join(os.homedir(), "Movies"),
          path.join(os.homedir(), "Desktop"),
        ]
      : []),
  ];
  try {
    if (!existsSync(candidatePath)) return null;
    const resolved = realpathSync(candidatePath);
    if (!statSync(resolved).isFile()) return null;
    if (isBlockedMediaFilenameOrExt(resolved, options)) {
      return null;
    }
    if (
      sharedRoot &&
      (isProtectedInternalPath(resolved, sharedRoot) || isProtectedSapBotSystemFile(resolved, sharedRoot))
    ) {
      return null;
    }
    for (const root of allowedRoots) {
      if (!root || !existsSync(root)) continue;
      const normalizedRoot = realpathSync(root);
      if (resolved === normalizedRoot || resolved.startsWith(`${normalizedRoot}${path.sep}`)) {
        return resolved;
      }
    }
  } catch {
    return null;
  }
  return null;
}

const BRIDGE_MEDIA_MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".bmp": "image/bmp",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".m4v": "video/x-m4v",
  ".mkv": "video/x-matroska",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".flac": "audio/flac",
  ".pdf": "application/pdf",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
  ".markdown": "text/plain; charset=utf-8",
  ".mdx": "text/plain; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
};

export const MAX_STANDARD_MEDIA_BYTES = 25 * 1024 * 1024;
export const MAX_STREAM_MEDIA_BYTES = 200 * 1024 * 1024;

const AUDIO_OR_VIDEO_EXTS = new Set([
  ".mp4",
  ".webm",
  ".mov",
  ".m4v",
  ".mkv",
  ".mp3",
  ".wav",
  ".ogg",
  ".m4a",
  ".aac",
  ".flac",
]);

/** Return true when a media path targets an audio or video container suitable for byte-range streaming. */
export function isAudioOrVideoMediaPath(filePath: string): boolean {
  const ext = path.extname(filePath.trim().replace(/[. ]+$/, "")).toLowerCase();
  return AUDIO_OR_VIDEO_EXTS.has(ext);
}

export type ParsedHttpByteRange =
  | { kind: "none" }
  | { kind: "invalid" }
  | { kind: "range"; start: number; end: number };

/**
 * Parse a single HTTP `Range: bytes=...` header against a file size.
 * Returns `none` when absent, `invalid` for malformed/unsatisfiable ranges, or inclusive `start..end`.
 */
export function parseHttpByteRange(rangeHeader: string | undefined, size: number): ParsedHttpByteRange {
  if (!rangeHeader?.trim()) {
    return { kind: "none" };
  }
  const match = /^bytes=([^\s,;]+)$/i.exec(rangeHeader.trim());
  if (!match || size <= 0) {
    return { kind: "invalid" };
  }
  const spec = match[1] ?? "";
  const dashIdx = spec.indexOf("-");
  if (dashIdx === -1) {
    return { kind: "invalid" };
  }
  const rawStart = spec.slice(0, dashIdx);
  const rawEnd = spec.slice(dashIdx + 1);
  if (!rawStart && !rawEnd) {
    return { kind: "invalid" };
  }
  if (!rawStart) {
    if (!/^\d+$/.test(rawEnd)) return { kind: "invalid" };
    const suffixLength = Number.parseInt(rawEnd, 10);
    if (!Number.isFinite(suffixLength) || suffixLength <= 0) {
      return { kind: "invalid" };
    }
    return { kind: "range", start: Math.max(0, size - suffixLength), end: size - 1 };
  }
  if (!/^\d+$/.test(rawStart)) return { kind: "invalid" };
  const start = Number.parseInt(rawStart, 10);
  if (!Number.isFinite(start) || start < 0 || start >= size) {
    return { kind: "invalid" };
  }
  if (!rawEnd) {
    return { kind: "range", start, end: size - 1 };
  }
  if (!/^\d+$/.test(rawEnd)) return { kind: "invalid" };
  const parsedEnd = Number.parseInt(rawEnd, 10);
  if (!Number.isFinite(parsedEnd) || parsedEnd < start) {
    return { kind: "invalid" };
  }
  return { kind: "range", start, end: Math.min(size - 1, parsedEnd) };
}

/** Infer a Content-Type header value for a bridge media file path. */
export function guessBridgeMediaMime(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return BRIDGE_MEDIA_MIME_BY_EXT[ext] ?? "application/octet-stream";
}

/** Collect all local interface IP addresses and loopback hostnames. */
export function getLocalHostIpSet(): Set<string> {
  const ips = new Set<string>(["localhost", "127.0.0.1", "::1", "[::1]"]);
  const interfaces = os.networkInterfaces();
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const addr of entries) {
      if (addr.address) {
        const clean = addr.address.split("%")[0]?.toLowerCase() ?? "";
        if (clean) {
          ips.add(clean);
          if (clean.includes(":")) {
            ips.add(`[${clean}]`);
          }
        }
      }
    }
  }
  return ips;
}

/** Return true when the IP string represents an IPv4 or IPv6 loopback address. */
export function isLoopbackIp(rawIp: string | undefined): boolean {
  if (!rawIp) return false;
  let ip = rawIp.trim().toLowerCase().split("%")[0] ?? "";
  if (ip.startsWith("::ffff:")) {
    ip = ip.slice(7);
  }
  return ip === "::1" || ip === "127.0.0.1" || ip.startsWith("127.");
}

/** Return true when the IP string falls within private, link-local, CGNAT, or loopback ranges. */
export function isPrivateOrLoopbackIp(rawIp: string | undefined): boolean {
  if (!rawIp) return false;
  let ip = rawIp.trim().toLowerCase().split("%")[0] ?? "";
  if (ip.startsWith("::ffff:")) {
    ip = ip.slice(7);
  }
  if (!ip) return false;
  if (ip === "::1" || ip === "127.0.0.1" || ip.startsWith("127.")) {
    return true;
  }
  const v4Match = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4Match) {
    const a = Number(v4Match[1]);
    const b = Number(v4Match[2]);
    const c = Number(v4Match[3]);
    const d = Number(v4Match[4]);
    if ([a, b, c, d].some((n) => n < 0 || n > 255)) return false;
    if (a === 127 || a === 10) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 169 && b === 254) return true;
    return false;
  }
  // IPv6 ULA (fc00::/7) or link-local (fe80::/10)
  if (/^f[cd][0-9a-f]{2}:/.test(ip) || /^fe[89ab][0-9a-f]:/.test(ip)) {
    return true;
  }
  return false;
}

/** Validate whether a browser Origin header belongs to a trusted local/LAN/Tailscale mobile web origin. */
export function isTrustedMobileWebOrigin(rawOrigin: string | undefined): string | null {
  if (!rawOrigin) return null;
  try {
    const parsed = new URL(rawOrigin);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase();
    const localHosts = getLocalHostIpSet();
    const isLocalMdns = host.endsWith(".local");
    const isTailscaleHttps = parsed.protocol === "https:" && host.endsWith(".ts.net");
    if (!localHosts.has(host) && !isLocalMdns && !isTailscaleHttps) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

/** Apply CORS headers for trusted mobile web origins or the configured public origin. */
export function applyBridgeCorsHeaders(
  req: IncomingMessage,
  res: ServerResponse,
  publicOrigin: string | null,
): void {
  const rawOrigin = typeof req.headers.origin === "string" ? req.headers.origin : undefined;
  const trustedOrigin =
    isTrustedMobileWebOrigin(rawOrigin) ??
    (rawOrigin && publicOrigin && rawOrigin === publicOrigin ? rawOrigin : null);
  if (trustedOrigin) {
    res.setHeader("Access-Control-Allow-Origin", trustedOrigin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, PUT, DELETE, OPTIONS");
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Authorization, Content-Type, X-SapBot-Admin-Pin, X-SapBot-Backup-Passphrase, X-SapBot-Passkey-Proof",
    );
  }
}

/** Write a JSON response with `Cache-Control: no-store`. */
export function writeJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

/** Normalize a configured public URL into `{ url, origin }`, or nulls if invalid/empty. */
export function normalizePublicUrl(rawUrl: string | undefined): {
  url: string | null;
  origin: string | null;
} {
  const trimmed = rawUrl?.trim();
  if (!trimmed) return { url: null, origin: null };
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { url: null, origin: null };
    }
    return {
      url: parsed.toString().replace(/\/+$/, ""),
      origin: parsed.origin,
    };
  } catch {
    return { url: null, origin: null };
  }
}

/** Determine whether an incoming request arrived over HTTPS (directly or via trusted proxy). */
export function isHttpsRequest(req: IncomingMessage, trustProxy: boolean, publicUrl: string | null): boolean {
  if ((req.socket as { encrypted?: boolean }).encrypted) {
    return true;
  }
  if (trustProxy) {
    const xfProto =
      typeof req.headers["x-forwarded-proto"] === "string"
        ? req.headers["x-forwarded-proto"].split(",")[0]?.trim().toLowerCase()
        : "";
    if (xfProto === "https") {
      return true;
    }
  }
  return Boolean(publicUrl?.startsWith("https://"));
}

function normalizeIpLiteral(raw: string): string | null {
  let ip = raw.trim().toLowerCase().split("%")[0] ?? "";
  if (ip.startsWith("::ffff:")) ip = ip.slice(7);
  if (!ip) return null;
  if (ip === "::1") return ip;
  if (/^(\d{1,3}\.){3}\d{1,3}$/.test(ip)) {
    const parts = ip.split(".").map((part) => Number(part));
    if (parts.every((part) => Number.isInteger(part) && part >= 0 && part <= 255)) return ip;
    return null;
  }
  if (ip.includes(":") && /^[0-9a-f:]+$/.test(ip)) return ip;
  return null;
}

function isCloudflareProxyTrusted(): boolean {
  return process.env.SAPBOT_CLOUDFLARED === "1" || process.env.SAPBOT_TRUST_CLOUDFLARE_PROXY === "1";
}

function resolveForwardedClientIp(rawXff: string): string | null {
  const parts = rawXff
    .split(",")
    .map((part) => normalizeIpLiteral(part))
    .filter((part): part is string => Boolean(part));
  let lanClient: string | null = null;
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    const candidate = parts[i];
    if (!candidate) continue;
    if (!isPrivateOrLoopbackIp(candidate)) return candidate;
    if (!isLoopbackIp(candidate) && !lanClient) lanClient = candidate;
  }
  return lanClient;
}

/** Resolve the effective client IP address, honoring proxy headers only when trustProxy is enabled on a private peer. */
export function getClientIp(req: IncomingMessage, trustProxy: boolean): string {
  const remote = req.socket.remoteAddress || "unknown";
  if (trustProxy && isPrivateOrLoopbackIp(remote)) {
    const xff = req.headers["x-forwarded-for"];
    const rawXff = typeof xff === "string" ? xff : Array.isArray(xff) ? xff.join(",") : "";
    const forwarded = resolveForwardedClientIp(rawXff);

    if (isCloudflareProxyTrusted()) {
      const cfConnectingIp =
        typeof req.headers["cf-connecting-ip"] === "string"
          ? normalizeIpLiteral(req.headers["cf-connecting-ip"])
          : null;
      if (cfConnectingIp) {
        if (isPrivateOrLoopbackIp(cfConnectingIp) && forwarded && !isPrivateOrLoopbackIp(forwarded)) {
          return forwarded;
        }
        return cfConnectingIp;
      }
    }

    if (forwarded) return forwarded;

    const xRealIp =
      typeof req.headers["x-real-ip"] === "string" ? normalizeIpLiteral(req.headers["x-real-ip"]) : null;
    if (xRealIp && !isPrivateOrLoopbackIp(xRealIp)) return xRealIp;
    if (xRealIp) return xRealIp;
  }
  return remote;
}

/** Evict expired entries and enforce a maximum map size for in-memory rate-limit and ticket tables. */
export function pruneRateMap<T>(
  map: Map<string, T>,
  isExpired: (entry: T) => boolean,
  maxEntries = 2000,
): void {
  if (map.size > 500) {
    for (const [key, entry] of map) {
      if (isExpired(entry)) {
        map.delete(key);
      }
    }
  }
  while (map.size >= maxEntries) {
    const oldest = map.keys().next().value;
    if (!oldest) break;
    map.delete(oldest);
  }
}

export interface LockoutEntry {
  count: number;
  lockedUntil: number;
}

export type RateLimitDecision = { ok: true } | { ok: false; retryAfterSeconds: number };

/** Check whether an IP (and optional global) lockout entry is currently active. */
export function checkLockoutRateLimit(
  ipMap: Map<string, LockoutEntry>,
  clientIp: string,
  globalEntry?: LockoutEntry,
): RateLimitDecision {
  const now = Date.now();
  pruneRateMap(ipMap, (entry) => entry.lockedUntil <= now);
  const ipEntry = ipMap.get(clientIp);
  const activeLockUntil = Math.max(ipEntry?.lockedUntil ?? 0, globalEntry?.lockedUntil ?? 0);
  if (activeLockUntil > now) {
    return {
      ok: false,
      retryAfterSeconds: Math.max(1, Math.ceil((activeLockUntil - now) / 1000)),
    };
  }
  return { ok: true };
}

/** Validate that every attachment path resides inside authorized agent/shared directories and is a regular file. */
export function validateAuthorizedAttachmentPaths(
  orchestrator: SapBotOrchestrator,
  res: ServerResponse,
  attachmentPaths: string[] | undefined,
  targetAgent: ReturnType<SapBotOrchestrator["listAgents"]>[number] | null,
): boolean {
  if (!attachmentPaths || attachmentPaths.length === 0) return true;
  try {
    assertAuthorizedChannelAttachmentPaths({
      attachmentPaths,
      sharedRoot: orchestrator.workspaceManager.sharedRoot,
      allowedAgents: targetAgent ? [targetAgent] : [],
      excludedCheckAgents: targetAgent ? [targetAgent] : [],
      requireAllExcludedCheckAgentsPass: Boolean(targetAgent),
    });
    return true;
  } catch (err) {
    writeJson(res, 403, {
      error: err instanceof Error ? err.message : "Attachment path is outside authorized directories.",
    });
    return false;
  }
}

/** Read or initialize the persisted bridge pairing snapshot from storage. */
export function readBridgePairingSnapshot(options: {
  db: SapBotOrchestrator["db"];
  port?: number;
  publicUrl?: string;
  mode?: "local" | "vps";
}): {
  environmentId: string;
  name: string;
  mode: "local" | "vps";
  publicUrl: string | null;
  lanUrls: string[];
  token: string;
  pairingUrl: string;
} {
  let token = options.db.getSetting(BRIDGE_TOKEN_KEY);
  if (!token || token.length < 32) {
    token = randomBytes(32).toString("hex");
    options.db.setSetting(BRIDGE_TOKEN_KEY, token);
  }
  const serverSettings = options.db.getServerSettings();
  const hostName = serverSettings.computerName.trim() || os.hostname() || "SapBot Server";
  const environmentId = options.db.getOrCreateEnvironmentId();
  const port = options.port ?? 4820;
  const normalizedPublic = normalizePublicUrl(options.publicUrl);
  const detectedUrls = collectCandidateUrls(port);
  const lanUrls = normalizedPublic.url
    ? [normalizedPublic.url, ...detectedUrls.filter((u) => u !== normalizedPublic.url)]
    : detectedUrls;
  const primaryUrl = normalizedPublic.url ?? lanUrls[0] ?? `http://127.0.0.1:${port}`;
  const pairingUrl = buildPairingUrl({
    url: primaryUrl,
    token,
    name: hostName,
    environmentId,
  });
  return {
    environmentId,
    name: hostName,
    mode: options.mode ?? "vps",
    publicUrl: normalizedPublic.url,
    lanUrls,
    token,
    pairingUrl,
  };
}
