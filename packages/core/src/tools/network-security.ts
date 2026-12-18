import { lookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import { Readable } from "node:stream";

export interface ResolvedPublicAddress {
  address: string;
  family: 4 | 6;
}

function parseIpv4Bytes(ip: string): [number, number, number, number] | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    nums.push(n);
  }
  return [nums[0] ?? 0, nums[1] ?? 0, nums[2] ?? 0, nums[3] ?? 0];
}

function isDisallowedIpv4Bytes(a: number, b: number, _c: number, _d: number): boolean {
  if (a === 0) return true; // 0.0.0.0/8 ("this network")
  if (a === 10) return true; // 10.0.0.0/8 RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT / Tailscale
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918
  if (a === 192 && b === 0 && _c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && _c === 2) return true; // TEST-NET-1
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmarking
  if (a >= 224) return true; // multicast & reserved (>= 224.0.0.0)
  return false;
}

function parseIpv6Hextets(rawIp: string): number[] | null {
  const ip = rawIp.toLowerCase();
  const doubleColonParts = ip.split("::");
  if (doubleColonParts.length > 2) return null;

  const parseSegment = (seg: string): number[] | null => {
    if (!seg) return [];
    const tokens = seg.split(":");
    const out: number[] = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i] ?? "";
      if (tok.includes(".")) {
        if (i !== tokens.length - 1) return null;
        const v4 = parseIpv4Bytes(tok);
        if (!v4) return null;
        out.push(((v4[0] << 8) | v4[1]) & 0xffff, ((v4[2] << 8) | v4[3]) & 0xffff);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(tok)) return null;
        out.push(Number.parseInt(tok, 16));
      }
    }
    return out;
  };

  if (doubleColonParts.length === 1) {
    const hextets = parseSegment(doubleColonParts[0] ?? "");
    return hextets && hextets.length === 8 ? hextets : null;
  }

  const head = parseSegment(doubleColonParts[0] ?? "");
  const tail = parseSegment(doubleColonParts[1] ?? "");
  if (!head || !tail) return null;
  const missing = 8 - (head.length + tail.length);
  if (missing < 1) return null;
  return [...head, ...Array<number>(missing).fill(0), ...tail];
}

function hextetsPairToDisallowedIpv4(hi: number, lo: number): boolean {
  return isDisallowedIpv4Bytes((hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff);
}

export function stripIpBrackets(host: string): string {
  const trimmed = host.trim().toLowerCase();
  const unwrapped = trimmed.startsWith("[") && trimmed.endsWith("]") ? trimmed.slice(1, -1) : trimmed;
  const zoneIdx = unwrapped.indexOf("%");
  return zoneIdx >= 0 ? unwrapped.slice(0, zoneIdx) : unwrapped;
}

export function isDisallowedIpAddress(rawIp: string): boolean {
  const ip = stripIpBrackets(rawIp);
  const family = isIP(ip);
  if (family === 4) {
    const bytes = parseIpv4Bytes(ip);
    return bytes ? isDisallowedIpv4Bytes(bytes[0], bytes[1], bytes[2], bytes[3]) : true;
  }
  if (family !== 6) {
    return false;
  }

  const h = parseIpv6Hextets(ip);
  if (h?.length !== 8) {
    return true;
  }

  const [h0, h1, h2, h3, h4, h5, h6, h7] = h as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];

  // Unspecified ::/128 or Loopback ::1/128
  if (
    h0 === 0 &&
    h1 === 0 &&
    h2 === 0 &&
    h3 === 0 &&
    h4 === 0 &&
    h5 === 0 &&
    h6 === 0 &&
    (h7 === 0 || h7 === 1)
  ) {
    return true;
  }

  // IPv4-mapped ::ffff:0:0/96 or IPv4-compatible ::/96 or IPv4-translated ::ffff:0:0:0/96
  if (
    h0 === 0 &&
    h1 === 0 &&
    h2 === 0 &&
    h3 === 0 &&
    ((h4 === 0 && (h5 === 0 || h5 === 0xffff)) || (h4 === 0xffff && h5 === 0))
  ) {
    return hextetsPairToDisallowedIpv4(h6, h7);
  }

  // NAT64 well-known prefix 64:ff9b::/96 -> check embedded IPv4; local-use 64:ff9b:1::/48 -> disallow
  if (h0 === 0x0064 && h1 === 0xff9b) {
    if (h2 === 0x0001) return true;
    if (h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0) {
      return hextetsPairToDisallowedIpv4(h6, h7);
    }
  }

  // 6to4 2002::/16 -> check embedded IPv4 in h1:h2
  if (h0 === 0x2002) {
    return hextetsPairToDisallowedIpv4(h1, h2);
  }

  // Teredo 2001:0000::/32 (can tunnel internal IPv4)
  if (h0 === 0x2001 && h1 === 0x0000) return true;
  // Benchmarking 2001:0002::/48
  if (h0 === 0x2001 && h1 === 0x0002 && h2 === 0x0000) return true;
  // Documentation 2001:db8::/32
  if (h0 === 0x2001 && h1 === 0x0db8) return true;
  // Discard-only 100::/64
  if (h0 === 0x0100 && h1 === 0 && h2 === 0 && h3 === 0) return true;
  // Unique Local fc00::/7
  if ((h0 & 0xfe00) === 0xfc00) return true;
  // Link-local fe80::/10
  if ((h0 & 0xffc0) === 0xfe80) return true;
  // Multicast ff00::/8
  if ((h0 & 0xff00) === 0xff00) return true;

  return false;
}

export function assertSafePublicUrlSync(rawUrl: string, options: { allowHttp?: boolean } = {}): URL {
  const parsed = new URL(rawUrl.trim());
  const allowHttp = options.allowHttp ?? true;
  if (parsed.protocol !== "https:" && (!allowHttp || parsed.protocol !== "http:")) {
    throw new Error(
      allowHttp ? "Only http:// and https:// URLs are supported." : "Only https:// URLs are supported.",
    );
  }

  const host = stripIpBrackets(parsed.hostname);
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    isDisallowedIpAddress(host)
  ) {
    throw new Error(`Refusing private/local network address: ${parsed.hostname}`);
  }
  return parsed;
}

const PUBLIC_HOST_DNS_CACHE_TTL_MS = 60_000;
const PUBLIC_HOST_DNS_CACHE_MAX_ENTRIES = 1024;
const publicHostDnsCache = new Map<string, { addresses: ResolvedPublicAddress[]; expiresAt: number }>();

/** Clears the positive public-host DNS validation cache (intended for tests or network reconfiguration). */
export function clearPublicHostDnsCache(): void {
  publicHostDnsCache.clear();
}

export async function resolveAndValidatePublicHost(host: string): Promise<ResolvedPublicAddress[]> {
  const cleanHost = stripIpBrackets(host);
  const ipFamily = isIP(cleanHost);
  if (ipFamily === 4 || ipFamily === 6) {
    if (isDisallowedIpAddress(cleanHost)) {
      throw new Error(`Refusing private/local network address: ${host}`);
    }
    return [{ address: cleanHost, family: ipFamily }];
  }

  const cacheKey = cleanHost.toLowerCase();
  const now = Date.now();
  const cached = publicHostDnsCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.addresses;
  }
  if (cached) {
    publicHostDnsCache.delete(cacheKey);
  }

  const records = await lookup(cleanHost, { all: true }).catch(() => null);
  if (!records || records.length === 0) {
    throw new Error(`Unable to resolve public DNS for host: ${host}`);
  }
  const validated: ResolvedPublicAddress[] = [];
  for (const rec of records) {
    if (isDisallowedIpAddress(rec.address)) {
      throw new Error(`Refusing DNS-resolved private/local address for host: ${host}`);
    }
    validated.push({
      address: rec.address,
      family: rec.family === 6 ? 6 : 4,
    });
  }
  if (publicHostDnsCache.size >= PUBLIC_HOST_DNS_CACHE_MAX_ENTRIES) {
    const oldestKey = publicHostDnsCache.keys().next().value;
    if (oldestKey !== undefined) {
      publicHostDnsCache.delete(oldestKey);
    }
  }
  publicHostDnsCache.set(cacheKey, {
    addresses: validated,
    expiresAt: now + PUBLIC_HOST_DNS_CACHE_TTL_MS,
  });
  return validated;
}

export async function assertSafePublicUrl(
  rawUrl: string,
  options: { allowHttp?: boolean; resolveDns?: boolean } = {},
): Promise<URL> {
  const parsed = assertSafePublicUrlSync(rawUrl, options);
  const host = stripIpBrackets(parsed.hostname);
  if (options.resolveDns !== false && isIP(host) === 0) {
    await resolveAndValidatePublicHost(host);
  }
  return parsed;
}

function isLoopbackHost(host: string): boolean {
  const clean = stripIpBrackets(host).toLowerCase();
  if (clean === "localhost" || clean.endsWith(".localhost")) return true;
  if (clean === "::1") return true;
  if (/^127\.(?:\d{1,3}\.){2}\d{1,3}$/.test(clean)) return true;
  if (clean.startsWith("::ffff:127.")) return true;
  return false;
}

/** Validate custom AI provider endpoints (allows localhost/127.0.0.1 for local Ollama/LM Studio, blocks metadata & private VPC SSRF). */
export function assertSafeProviderEndpointUrlSync(rawUrl: string): URL {
  const parsed = new URL(rawUrl.trim());
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("Only http:// and https:// provider URLs are supported.");
  }
  const host = stripIpBrackets(parsed.hostname);
  if (!host) {
    throw new Error("Provider URL must include a valid hostname.");
  }
  if (isLoopbackHost(host)) {
    return parsed;
  }
  if (host.endsWith(".local") || host.endsWith(".internal") || isDisallowedIpAddress(host)) {
    throw new Error(`Refusing private/metadata provider address: ${parsed.hostname}`);
  }
  return parsed;
}

export async function assertSafeProviderEndpointUrl(
  rawUrl: string,
  options: { resolveDns?: boolean } = {},
): Promise<URL> {
  const parsed = assertSafeProviderEndpointUrlSync(rawUrl);
  const host = stripIpBrackets(parsed.hostname);
  if (options.resolveDns !== false && !isLoopbackHost(host) && isIP(host) === 0) {
    await resolveAndValidatePublicHost(host);
  }
  return parsed;
}

async function serializeFetchBody(
  body: string | Buffer | FormData | undefined,
  headers: Record<string, string>,
): Promise<Buffer | undefined> {
  if (body === undefined) return undefined;
  if (typeof body === "string") return Buffer.from(body, "utf8");
  if (Buffer.isBuffer(body)) return body;
  const tempReq = new Request("http://localhost", { method: "POST", body });
  const contentType = tempReq.headers.get("content-type");
  if (contentType && !Object.keys(headers).some((k) => k.toLowerCase() === "content-type")) {
    headers["content-type"] = contentType;
  }
  return Buffer.from(await tempReq.arrayBuffer());
}

function sendPinnedHttpRequest(
  parsed: URL,
  pinnedRecords: ResolvedPublicAddress[],
  options: {
    method: string;
    headers?: Record<string, string>;
    bodyBuffer?: Buffer;
    signal?: AbortSignal;
  },
): Promise<Response> {
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(options.signal.reason ?? new Error("Request aborted"));
      return;
    }

    const transport = parsed.protocol === "https:" ? https : http;
    const reqHeaders: Record<string, string> = { ...(options.headers ?? {}) };
    if (options.bodyBuffer && !Object.keys(reqHeaders).some((k) => k.toLowerCase() === "content-length")) {
      reqHeaders["content-length"] = String(options.bodyBuffer.byteLength);
    }

    const customLookup: NonNullable<http.RequestOptions["lookup"]> = (_hostname, lookupOpts, cb) => {
      const fallback = pinnedRecords[0];
      if (!fallback) {
        cb(new Error("No pinned public address"), "", 4);
        return;
      }
      const maybeOpts = lookupOpts as unknown;
      if (typeof maybeOpts === "function") {
        (maybeOpts as (err: NodeJS.ErrnoException | null, address: string, family: number) => void)(
          null,
          fallback.address,
          fallback.family,
        );
        return;
      }
      if (lookupOpts && typeof lookupOpts === "object" && "all" in lookupOpts && lookupOpts.all) {
        cb(
          null,
          pinnedRecords.map((rec) => ({ address: rec.address, family: rec.family })),
        );
        return;
      }
      const reqFamily =
        lookupOpts && typeof lookupOpts === "object" && "family" in lookupOpts
          ? lookupOpts.family
          : undefined;
      const chosen =
        (reqFamily ? pinnedRecords.find((rec) => rec.family === reqFamily) : undefined) ?? fallback;
      cb(null, chosen.address, chosen.family);
    };

    const req = transport.request(
      parsed,
      {
        method: options.method,
        headers: reqHeaders,
        lookup: customLookup,
        signal: options.signal,
        timeout: 30_000,
      },
      (res) => {
        const status = res.statusCode ?? 200;
        const headers = new Headers();
        for (const [key, val] of Object.entries(res.headers)) {
          if (Array.isArray(val)) {
            for (const v of val) headers.append(key, v);
          } else if (typeof val === "string") {
            headers.set(key, val);
          }
        }
        const noBody =
          status === 204 || status === 205 || status === 304 || options.method.toUpperCase() === "HEAD";
        if (noBody) {
          res.resume();
          resolve(
            new Response(null, {
              status,
              statusText: res.statusMessage ?? "",
              headers,
            }),
          );
          return;
        }
        const webStream = Readable.toWeb(res) as unknown as ReadableStream<Uint8Array>;
        resolve(
          new Response(webStream, {
            status,
            statusText: res.statusMessage ?? "",
            headers,
          }),
        );
      },
    );

    req.on("timeout", () => {
      req.destroy(new Error("Upstream request timed out"));
    });
    req.on("error", reject);
    if (options.bodyBuffer) {
      req.write(options.bodyBuffer);
    }
    req.end();
  });
}

export async function safePublicFetch(
  rawUrl: string,
  options: {
    allowHttp?: boolean;
    resolveDns?: boolean;
    maxRedirects?: number;
    method?: string;
    headers?: Record<string, string>;
    body?: string | Buffer | FormData;
    signal?: AbortSignal;
  } = {},
): Promise<{ response: Response; finalUrl: string }> {
  const maxRedirects = options.maxRedirects ?? 5;
  let currentUrl = rawUrl;
  let currentMethod = (options.method ?? "GET").toUpperCase();
  let currentBody = options.body;

  const currentHeaders = options.headers ? { ...options.headers } : {};

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const parsed = assertSafePublicUrlSync(currentUrl, {
      allowHttp: options.allowHttp ?? true,
    });
    const host = stripIpBrackets(parsed.hostname);
    const usePinnedHttp = options.resolveDns !== false && isIP(host) === 0;

    let res: Response;
    if (usePinnedHttp) {
      const pinnedRecords = await resolveAndValidatePublicHost(host);
      const attemptHeaders = { ...currentHeaders };
      const bodyBuffer = await serializeFetchBody(currentBody, attemptHeaders);
      res = await sendPinnedHttpRequest(parsed, pinnedRecords, {
        method: currentMethod,
        headers: attemptHeaders,
        bodyBuffer,
        signal: options.signal,
      });
    } else {
      const fetchBody: BodyInit | undefined =
        currentBody === undefined
          ? undefined
          : typeof currentBody === "string" || currentBody instanceof FormData
            ? currentBody
            : new Uint8Array(currentBody);
      res = await fetch(parsed.toString(), {
        method: currentMethod,
        headers: Object.keys(currentHeaders).length > 0 ? currentHeaders : undefined,
        body: fetchBody,
        redirect: "manual",
        signal: options.signal,
      });
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) {
        return { response: res, finalUrl: parsed.toString() };
      }
      await res.body?.cancel().catch(() => {});
      const nextUrl = new URL(location, parsed);
      if (nextUrl.origin !== parsed.origin) {
        for (const h of Object.keys(currentHeaders)) {
          if (/^(authorization|cookie|proxy-authorization)$/i.test(h)) {
            delete currentHeaders[h];
          }
        }
      }
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && currentMethod === "POST")) {
        currentMethod = "GET";
        currentBody = undefined;
        for (const h of Object.keys(currentHeaders)) {
          if (/^(content-type|content-length)$/i.test(h)) {
            delete currentHeaders[h];
          }
        }
      }
      currentUrl = nextUrl.toString();
      continue;
    }

    return { response: res, finalUrl: parsed.toString() };
  }

  throw new Error(`Too many HTTP redirects (> ${maxRedirects}).`);
}

let browserNoSandboxWarned = false;

export interface ChromiumSandboxResolution {
  sandboxEnabled: boolean;
  args: string[];
  warning: string | null;
}

export function resolveChromiumSandboxArgs(options?: {
  env?: NodeJS.ProcessEnv;
  includeBackgroundNetworking?: boolean;
  warn?: boolean;
  logger?: (message: string) => void;
}): ChromiumSandboxResolution {
  const env = options?.env ?? process.env;
  const raw = (env.SAPBOT_BROWSER_NO_SANDBOX ?? "").trim().toLowerCase();
  const disableSandbox = raw === "1" || raw === "true" || raw === "yes";
  const rawUseShm = (env.SAPBOT_BROWSER_USE_SHM ?? "").trim().toLowerCase();
  const useShm = rawUseShm === "1" || rawUseShm === "true" || rawUseShm === "yes";
  const args: string[] = [];

  if (disableSandbox) {
    args.push("--no-sandbox", "--disable-setuid-sandbox");
  }
  if (!useShm) {
    args.push("--disable-dev-shm-usage");
  }
  if (options?.includeBackgroundNetworking) {
    args.push("--disable-background-networking");
  }

  const warning = disableSandbox
    ? "[SapBot][BrowserSandbox] Chromium sandbox is DISABLED via SAPBOT_BROWSER_NO_SANDBOX. Use only inside trusted, kernel-restricted containers without userns/seccomp support."
    : null;

  if (warning && options?.warn !== false) {
    if (options?.logger) {
      options.logger(warning);
    } else if (!browserNoSandboxWarned) {
      browserNoSandboxWarned = true;
      console.warn(warning);
    }
  }

  return {
    sandboxEnabled: !disableSandbox,
    args,
    warning,
  };
}
