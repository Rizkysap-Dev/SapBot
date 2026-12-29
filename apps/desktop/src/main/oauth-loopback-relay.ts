import http from "node:http";

export interface LoopbackRelayResult {
  ok: boolean;
  callbackUrl?: string | null;
  reason?: string;
}

interface ActiveRelay {
  port: number;
  server: http.Server;
  timer: ReturnType<typeof setTimeout>;
  finish: (result: LoopbackRelayResult) => void;
}

const activeRelays = new Map<number, ActiveRelay>();

const SUCCESS_HTML = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>SapBot Login</title>
    <style>
      body { font-family: -apple-system, BlinkMacSystemFont, sans-serif; background: #0f172a; color: #e2e8f0; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; }
      .card { background: #1e293b; border: 1px solid #334155; border-radius: 14px; padding: 28px 32px; text-align: center; max-width: 420px; }
      h1 { font-size: 18px; margin: 0 0 8px; color: #34d399; }
      p { font-size: 14px; margin: 0; color: #cbd5e1; line-height: 1.5; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>Login Berhasil</h1>
      <p>Kredensial berhasil diteruskan ke SapBot. Silakan tutup tab ini dan kembali ke aplikasi SapBot.</p>
    </div>
  </body>
</html>`;

export function cancelLoopbackOAuthRelay(port?: number): void {
  const ports = typeof port === "number" ? [port] : Array.from(activeRelays.keys());
  for (const targetPort of ports) {
    const relay = activeRelays.get(targetPort);
    if (!relay) continue;
    relay.finish({ ok: false, reason: "cancelled" });
  }
}

/**
 * Listen ephemerally on `127.0.0.1:<port>` on the Desktop Mac so remote VPS OAuth flows
 * (e.g. Codex localhost:1455, Antigravity localhost:<port>) automatically forward redirects back to the server.
 */
export function awaitLoopbackOAuthCallback(port: number, timeoutMs = 180_000): Promise<LoopbackRelayResult> {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    return Promise.resolve({ ok: false, reason: "invalid-port" });
  }

  cancelLoopbackOAuthRelay(port);

  return new Promise<LoopbackRelayResult>((resolve) => {
    let settled = false;
    let server: http.Server;
    let ipv6Server: http.Server | null = null;

    const cleanupAndResolve = (result: LoopbackRelayResult) => {
      if (settled) return;
      settled = true;
      const entry = activeRelays.get(port);
      if (entry && entry.server === server) {
        activeRelays.delete(port);
        clearTimeout(entry.timer);
      }
      try {
        server.closeAllConnections?.();
        server.close();
      } catch {
        // Ignore server close errors
      }
      try {
        ipv6Server?.closeAllConnections?.();
        ipv6Server?.close();
      } catch {
        // Ignore IPv6 close errors
      }
      resolve(result);
    };

    const handleRequest = (req: http.IncomingMessage, res: http.ServerResponse) => {
      const reqUrl = req.url ?? "/";
      if (reqUrl === "/favicon.ico") {
        res.writeHead(204);
        res.end();
        return;
      }
      const parsed = new URL(reqUrl, `http://127.0.0.1:${port}`);
      const hasOAuthParams =
        parsed.searchParams.has("code") ||
        parsed.searchParams.has("state") ||
        parsed.searchParams.has("error") ||
        parsed.pathname.includes("callback");
      if (!hasOAuthParams) {
        res.writeHead(204);
        res.end();
        return;
      }

      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(SUCCESS_HTML, () => {
        cleanupAndResolve({
          ok: true,
          callbackUrl: `http://127.0.0.1:${port}${reqUrl}`,
        });
      });
    };

    server = http.createServer(handleRequest);

    server.once("error", (err: NodeJS.ErrnoException) => {
      cleanupAndResolve({
        ok: false,
        reason: err.code === "EADDRINUSE" ? "already-bound-locally" : err.message,
      });
    });

    const timer = setTimeout(() => {
      cleanupAndResolve({ ok: false, reason: "timed-out" });
    }, timeoutMs);
    timer.unref?.();

    activeRelays.set(port, { port, server, timer, finish: cleanupAndResolve });
    server.listen(port, "127.0.0.1");
    ipv6Server = http.createServer(handleRequest);
    ipv6Server.listen(port, "::1");
    ipv6Server.on("error", () => {
      // IPv6 loopback is optional when the host stack does not expose ::1.
    });
  });
}
