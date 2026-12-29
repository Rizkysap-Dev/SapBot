import { createReadStream, statSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { guessBridgeMediaMime, parseHttpByteRange } from "@sapbot/core";

const HOP_BY_HOP_HEADERS = [
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
] as const;

export const MEDIA_PROTOCOL_CORS_HEADERS: Readonly<Record<string, string>> = {
  "Access-Control-Allow-Origin": "*",
};

/**
 * Normalizes upstream remote `/api/media` response headers for Electron's `sapbot-media://`
 * custom protocol. Node's `fetch()` transparently decompresses `upstream.body` (e.g. Cloudflare
 * `br`/`gzip`) while keeping `content-encoding` and compressed `content-length` on `upstream.headers`;
 * forwarding those headers verbatim causes Chromium to fail decoding with `Failed to fetch`.
 */
export function buildRemoteMediaResponseHeaders(upstreamHeaders: Headers, remotePath: string): Headers {
  const headers = new Headers(upstreamHeaders);
  const hadContentEncoding = headers.has("content-encoding");
  headers.delete("content-encoding");
  if (hadContentEncoding) {
    headers.delete("content-length");
  }
  for (const name of HOP_BY_HOP_HEADERS) {
    headers.delete(name);
  }
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set("X-Content-Type-Options", "nosniff");
  if (path.extname(remotePath).toLowerCase() === ".svg") {
    headers.set("Content-Security-Policy", "sandbox");
  }
  return headers;
}

/**
 * Serve a validated local media file for the custom `sapbot-media://` protocol with full
 * HTTP `Range` (`206 Partial Content`), `416`, and `HEAD` support so Chromium `<video>` seek/buffering never stalls.
 */
export function serveLocalMediaRequest(
  safePath: string,
  request: { method?: string; headers: Headers },
  options?: { isDownload?: boolean },
): Response {
  const method = (request.method ?? "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    return new Response("Method Not Allowed", {
      status: 405,
      headers: { ...MEDIA_PROTOCOL_CORS_HEADERS, Allow: "GET, HEAD" },
    });
  }

  let stat: ReturnType<typeof statSync>;
  try {
    stat = statSync(safePath);
  } catch {
    return new Response("Media file not found", {
      status: 404,
      headers: MEDIA_PROTOCOL_CORS_HEADERS,
    });
  }
  if (!stat.isFile()) {
    return new Response("Media file not found", {
      status: 404,
      headers: MEDIA_PROTOCOL_CORS_HEADERS,
    });
  }

  const isDownload = options?.isDownload === true;
  const rangeHeader = request.headers.get("range") ?? undefined;
  const parsedRange = parseHttpByteRange(rangeHeader, stat.size);
  if (parsedRange.kind === "invalid") {
    return new Response(null, {
      status: 416,
      headers: {
        ...MEDIA_PROTOCOL_CORS_HEADERS,
        "Content-Range": `bytes */${stat.size}`,
        "Accept-Ranges": "bytes",
      },
    });
  }

  const isPartial = parsedRange.kind === "range";
  const contentLength = isPartial ? parsedRange.end - parsedRange.start + 1 : stat.size;
  const isSvg = path.extname(safePath).toLowerCase() === ".svg";
  const safeBaseName = path.basename(safePath).replace(/["\r\n]/g, "_");

  const headers = new Headers({
    ...MEDIA_PROTOCOL_CORS_HEADERS,
    "Content-Type": isDownload ? "application/octet-stream" : guessBridgeMediaMime(safePath),
    "Content-Length": String(contentLength),
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=60",
    "X-Content-Type-Options": "nosniff",
  });
  if (isPartial) {
    headers.set("Content-Range", `bytes ${parsedRange.start}-${parsedRange.end}/${stat.size}`);
  }
  if (isSvg || isDownload) {
    headers.set("Content-Security-Policy", "sandbox");
    headers.set("Content-Disposition", isDownload ? `attachment; filename="${safeBaseName}"` : "attachment");
  }

  if (method === "HEAD") {
    return new Response(null, {
      status: isPartial ? 206 : 200,
      headers,
    });
  }

  const nodeStream = isPartial
    ? createReadStream(safePath, { start: parsedRange.start, end: parsedRange.end })
    : createReadStream(safePath);
  const webStream = Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>;

  return new Response(webStream, {
    status: isPartial ? 206 : 200,
    headers,
  });
}
