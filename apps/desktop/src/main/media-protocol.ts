import { createReadStream, statSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { guessBridgeMediaMime, parseHttpByteRange } from "@sapbot/core";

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
      headers: { Allow: "GET, HEAD" },
    });
  }

  let stat: ReturnType<typeof statSync>;
  try {
    stat = statSync(safePath);
  } catch {
    return new Response("Media file not found", { status: 404 });
  }
  if (!stat.isFile()) {
    return new Response("Media file not found", { status: 404 });
  }

  const isDownload = options?.isDownload === true;
  const rangeHeader = request.headers.get("range") ?? undefined;
  const parsedRange = parseHttpByteRange(rangeHeader, stat.size);
  if (parsedRange.kind === "invalid") {
    return new Response(null, {
      status: 416,
      headers: {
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
