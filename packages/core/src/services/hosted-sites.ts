import { createReadStream, existsSync } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import type { HostedSite } from "@sapbot/contracts";

const MAX_HOSTED_FILE_BYTES = 50 * 1024 * 1024; // 50 MB

const MIME_MAP: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

const SENSITIVE_FILE_EXTENSIONS = new Set([".pem", ".key", ".p12", ".pfx", ".jks", ".keystore", ".crt"]);
const SENSITIVE_FILENAMES = new Set(["id_rsa", "id_ed25519", "id_ecdsa", "id_dsa", ".ds_store"]);

function isSensitiveHostedRelativePath(relPath: string): boolean {
  const segments = relPath.split(/[\\/]+/).filter(Boolean);
  for (const seg of segments) {
    const lower = seg.toLowerCase();
    if (seg.startsWith(".") && lower !== ".well-known") {
      return true;
    }
    if (SENSITIVE_FILENAMES.has(lower) || lower.startsWith(".env")) {
      return true;
    }
  }
  const base = segments[segments.length - 1]?.toLowerCase() ?? "";
  if (SENSITIVE_FILE_EXTENSIONS.has(path.extname(base))) {
    return true;
  }
  return false;
}

interface ActiveSiteServer {
  site: HostedSite;
  server: http.Server;
}

export class HostedSitesManager {
  readonly #servers = new Map<string, ActiveSiteServer>();
  readonly #starting = new Map<string, Promise<HostedSite>>();
  readonly #cancelledStarts = new Set<string>();

  isRunning(siteId: string): boolean {
    return this.#servers.has(siteId);
  }

  getListeningPort(siteId: string): number | null {
    const active = this.#servers.get(siteId);
    if (!active) return null;
    const addr = active.server.address();
    return addr && typeof addr === "object" ? addr.port : active.site.localPort;
  }

  async startSite(site: HostedSite): Promise<HostedSite> {
    if (this.#servers.has(site.id)) {
      return { ...site, status: "running" };
    }
    const inflight = this.#starting.get(site.id);
    if (inflight) {
      this.#cancelledStarts.delete(site.id);
      return inflight;
    }

    this.#cancelledStarts.delete(site.id);
    const run = this.#startSiteInternal(site);
    this.#starting.set(site.id, run);
    try {
      return await run;
    } finally {
      this.#starting.delete(site.id);
    }
  }

  async #startSiteInternal(site: HostedSite): Promise<HostedSite> {
    if (this.#servers.has(site.id)) {
      return { ...site, status: "running" };
    }

    if (!existsSync(site.directoryPath)) {
      throw new Error(`Directory does not exist: ${site.directoryPath}`);
    }

    const rootReal = await realpath(site.directoryPath);
    if (this.#cancelledStarts.has(site.id)) {
      throw new Error("Site start cancelled.");
    }

    const server = http.createServer(async (req, res) => {
      try {
        if (req.method !== "GET" && req.method !== "HEAD") {
          res.writeHead(405, {
            "Content-Type": "text/plain; charset=utf-8",
            "X-Content-Type-Options": "nosniff",
            Allow: "GET, HEAD",
          });
          res.end("Method Not Allowed");
          return;
        }
        let reqUrl: URL;
        try {
          reqUrl = new URL(req.url ?? "/", `http://127.0.0.1:${site.localPort}`);
        } catch {
          res.writeHead(400, {
            "Content-Type": "text/plain; charset=utf-8",
            "X-Content-Type-Options": "nosniff",
          });
          res.end("Bad Request");
          return;
        }
        let decodedPath: string;
        try {
          decodedPath = decodeURIComponent(reqUrl.pathname);
        } catch {
          res.writeHead(400, {
            "Content-Type": "text/plain; charset=utf-8",
            "X-Content-Type-Options": "nosniff",
          });
          res.end("Bad Request");
          return;
        }
        if (
          decodedPath.includes("\\") ||
          decodedPath.includes("\0") ||
          decodedPath.split("/").includes("..") ||
          isSensitiveHostedRelativePath(decodedPath)
        ) {
          res.writeHead(403, {
            "Content-Type": "text/plain; charset=utf-8",
            "X-Content-Type-Options": "nosniff",
          });
          res.end("Forbidden");
          return;
        }
        if (decodedPath === "/") decodedPath = "/index.html";
        const candidate = path.resolve(rootReal, `.${decodedPath}`);

        if (!candidate.startsWith(`${rootReal}${path.sep}`) && candidate !== rootReal) {
          res.writeHead(403, {
            "Content-Type": "text/plain; charset=utf-8",
            "X-Content-Type-Options": "nosniff",
          });
          res.end("Forbidden");
          return;
        }

        let targetFile = candidate;
        const candidateStat = await stat(targetFile).catch(() => null);
        if (candidateStat?.isDirectory()) {
          targetFile = path.join(targetFile, "index.html");
        }

        const fileStat = await stat(targetFile).catch(() => null);
        if (!fileStat?.isFile()) {
          // SPA fallback for extensionless client routes
          const spaIndex = path.join(rootReal, "index.html");
          const hasExt = path.extname(decodedPath).length > 0;
          if (!hasExt && existsSync(spaIndex)) {
            targetFile = spaIndex;
          } else {
            res.writeHead(404, {
              "Content-Type": "text/plain; charset=utf-8",
              "X-Content-Type-Options": "nosniff",
            });
            res.end("Not Found");
            return;
          }
        }

        const resolvedFile = await realpath(targetFile);
        if (resolvedFile !== rootReal && !resolvedFile.startsWith(`${rootReal}${path.sep}`)) {
          res.writeHead(403, {
            "Content-Type": "text/plain; charset=utf-8",
            "X-Content-Type-Options": "nosniff",
          });
          res.end("Forbidden");
          return;
        }
        const resolvedRel = path.relative(rootReal, resolvedFile);
        if (isSensitiveHostedRelativePath(resolvedRel)) {
          res.writeHead(403, {
            "Content-Type": "text/plain; charset=utf-8",
            "X-Content-Type-Options": "nosniff",
          });
          res.end("Forbidden");
          return;
        }

        const resolvedStat = await stat(resolvedFile);
        if (!resolvedStat.isFile()) {
          res.writeHead(404, {
            "Content-Type": "text/plain; charset=utf-8",
            "X-Content-Type-Options": "nosniff",
          });
          res.end("Not Found");
          return;
        }
        if (resolvedStat.size > MAX_HOSTED_FILE_BYTES) {
          res.writeHead(413, {
            "Content-Type": "text/plain; charset=utf-8",
            "X-Content-Type-Options": "nosniff",
          });
          res.end("Payload Too Large");
          return;
        }

        const ext = path.extname(resolvedFile).toLowerCase();
        const contentType = MIME_MAP[ext] ?? "application/octet-stream";
        const headers: Record<string, string> = {
          "Content-Type": contentType,
          "Content-Length": String(resolvedStat.size),
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        };
        if (ext === ".svg") {
          headers["Content-Security-Policy"] = "sandbox";
        } else if (ext === ".html" || ext === ".htm" || ext === ".xhtml") {
          headers["Content-Security-Policy"] = "sandbox allow-scripts allow-forms allow-popups";
        }
        res.writeHead(200, headers);
        if (req.method === "HEAD") {
          res.end();
        } else {
          await new Promise<void>((resolveStream, rejectStream) => {
            const stream = createReadStream(resolvedFile);
            stream.on("error", rejectStream);
            res.on("close", () => stream.destroy());
            res.on("finish", resolveStream);
            stream.pipe(res);
          });
        }
      } catch (err) {
        console.warn(
          `[HostedSitesManager] Request error on port ${site.localPort}: ${err instanceof Error ? err.message : String(err)}`,
        );
        if (!res.headersSent) {
          res.writeHead(500, {
            "Content-Type": "text/plain; charset=utf-8",
            "X-Content-Type-Options": "nosniff",
          });
          res.end("Internal Server Error");
        } else {
          res.destroy();
        }
      }
    });

    server.keepAliveTimeout = 65_000;
    server.headersTimeout = 66_000;

    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(site.localPort, "127.0.0.1", () => {
        server.removeListener("error", reject);
        resolve();
      });
    });

    if (this.#cancelledStarts.has(site.id)) {
      server.closeIdleConnections?.();
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
      throw new Error("Site start cancelled.");
    }

    this.#servers.set(site.id, { site: { ...site, status: "running" }, server });
    return { ...site, status: "running" };
  }

  async stopSite(siteId: string): Promise<void> {
    if (this.#starting.has(siteId)) {
      this.#cancelledStarts.add(siteId);
      await this.#starting.get(siteId)?.catch(() => {});
    }
    const active = this.#servers.get(siteId);
    if (!active) return;
    this.#servers.delete(siteId);
    active.server.closeIdleConnections?.();
    active.server.closeAllConnections?.();
    await new Promise<void>((resolve) => {
      active.server.close(() => resolve());
    });
  }

  async stopAll(): Promise<void> {
    const ids = new Set<string>([...this.#servers.keys(), ...this.#starting.keys()]);
    await Promise.all([...ids].map((id) => this.stopSite(id)));
  }
}
