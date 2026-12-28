import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import {
  buildPairingUrl,
  type EnvironmentDescriptor,
  type HostBridgeInfo,
  normalizeVpsConnectUrl,
} from "@sapbot/contracts";
import QRCode from "qrcode";
import { ZodError } from "zod";
import type { SapBotOrchestrator } from "../runtime/orchestrator.js";
import { BridgeAuthMiddleware } from "./auth-middleware.js";
import {
  applyBridgeCorsHeaders,
  BRIDGE_PAUSED_KEY,
  collectCandidateUrls,
  normalizePublicUrl,
  readBridgePairingSnapshot,
  writeJson,
} from "./http-helpers.js";
import { handleA2AAndPluginRoutes, handlePublicA2ARoutes } from "./routes/a2a-routes.js";
import { handleAgentsThreadsRoutes } from "./routes/agents-threads-routes.js";
import { handleArtifactRoutes } from "./routes/artifacts-routes.js";
import { handleAuthRoutes, handlePublicAuthRoutes } from "./routes/auth-routes.js";
import {
  handleChannelsWorkflowsRoutes,
  handlePublicWebhookRoutes,
} from "./routes/channels-workflows-routes.js";
import { handleConnectorsMacNodeRoutes } from "./routes/connectors-macnode-routes.js";
import { handleDailyBriefRoutes } from "./routes/daily-brief-routes.js";
import { handleProjectsIssuesRoutes } from "./routes/projects-issues-routes.js";
import { handleProvidersVaultRoutes } from "./routes/providers-vault-routes.js";
import { handlePublicSiteProxyRoutes, handleRemoteDesktopRoutes } from "./routes/remote-desktop-routes.js";
import type { PreAuthRouteContext, RouteContext, SitePreviewState } from "./routes/route-context.js";
import { handlePublicWebDashboardRoutes } from "./web-dashboard.js";
import { BridgeWsHub } from "./ws-hub.js";

/** Render a text payload (pairing URI or standalone VPS server URL) as a crisp QR PNG data URL. */
export async function renderQrCodeDataUrl(text: string): Promise<string> {
  return QRCode.toDataURL(text, {
    width: 320,
    margin: 2,
    color: { dark: "#0f172a", light: "#ffffff" },
  });
}

export { readBridgePairingSnapshot };

export interface HostBridgeOptions {
  orchestrator: SapBotOrchestrator;
  host?: string;
  port?: number;
  publicUrl?: string;
  mode?: "local" | "vps";
  version?: string;
  trustProxy?: boolean;
  failOnPortInUse?: boolean;
}

/**
 * HTTP + WebSocket bridge facade exposing SapBot orchestrator capabilities to mobile,
 * desktop, hosted site previews, webhooks, and remote Mac Node relays.
 */
export class HostBridgeServer {
  private readonly orchestrator: SapBotOrchestrator;
  private readonly listenHost: string;
  private readonly requestedPort: number;
  private readonly publicUrl: string | null;
  private readonly publicOrigin: string | null;
  private readonly mode: "local" | "vps";
  private readonly version: string;
  private readonly trustProxy: boolean;
  private readonly failOnPortInUse: boolean;

  private readonly auth: BridgeAuthMiddleware;
  private readonly wsHub: BridgeWsHub;
  private readonly sitePreview: SitePreviewState = {
    tickets: new Map(),
    sessions: new Map(),
  };

  private httpServer: http.Server | null = null;
  private runtimeBridgeFilePath: string | null = null;
  private boundPort = 0;
  private healthPaused: boolean;

  constructor(options: HostBridgeOptions) {
    this.orchestrator = options.orchestrator;
    this.healthPaused = this.isPaused();
    this.listenHost = options.host ?? "0.0.0.0";
    this.requestedPort = options.port ?? 4820;
    const normalized = normalizePublicUrl(options.publicUrl);
    this.publicUrl = normalized.url;
    this.publicOrigin = normalized.origin;
    this.mode = options.mode ?? options.orchestrator.mode;
    this.version = options.version ?? options.orchestrator.version;
    this.trustProxy = Boolean(options.trustProxy);
    this.failOnPortInUse = Boolean(options.failOnPortInUse);

    this.auth = new BridgeAuthMiddleware({
      orchestrator: this.orchestrator,
      mode: this.mode,
      publicUrl: this.publicUrl,
      publicOrigin: this.publicOrigin,
      trustProxy: this.trustProxy,
    });
    this.wsHub = new BridgeWsHub({
      orchestrator: this.orchestrator,
      auth: this.auth,
      isPaused: () => this.isPaused(),
    });
  }

  getDescriptor(): EnvironmentDescriptor {
    return {
      ...this.orchestrator.getEnvironmentDescriptor(),
      mode: this.mode,
      version: this.version,
      paused: this.isPaused(),
    };
  }

  getToken(): string {
    return this.auth.getToken();
  }

  isPaused(): boolean {
    return this.orchestrator.db.getSetting(BRIDGE_PAUSED_KEY) === "true";
  }

  setPaused(paused: boolean): boolean {
    this.orchestrator.db.setSetting(BRIDGE_PAUSED_KEY, paused ? "true" : "false");
    this.healthPaused = paused;
    if (paused) {
      this.auth.clearTickets();
      this.sitePreview.tickets.clear();
      this.sitePreview.sessions.clear();
      this.wsHub.closeAllSockets(4002, "Mobile bridge paused");
    }
    const hostLabel = this.mode === "vps" ? "VPS" : "host Mac";
    this.orchestrator.db.appendAuditLog({
      actor: "Owner",
      category: "bridge",
      action: paused ? "Pause Mobile Bridge" : "Resume Mobile Bridge",
      detail: paused
        ? `Paused Mobile Bridge remote access on ${hostLabel}.`
        : `Resumed Mobile Bridge remote access on ${hostLabel}.`,
    });
    return this.isPaused();
  }

  hasAdminPin(): boolean {
    return this.auth.hasAdminPin();
  }

  setAdminPin(pin: string): void {
    this.auth.setAdminPin(pin);
  }

  clearAdminPin(): void {
    this.auth.clearAdminPin();
  }

  async verifyLocalAdminPin(
    presentedPin: string,
    actionLabel: string,
  ): Promise<{ ok: boolean; error?: string }> {
    const check = await this.auth.verifyAdminPinForActor(
      "local-desktop",
      "Desktop Owner",
      presentedPin,
      actionLabel,
    );
    return check.ok ? { ok: true } : { ok: false, error: check.error };
  }

  rotateToken(): string {
    const fresh = this.auth.rotateTokenSecret();
    this.auth.clearTickets();
    this.sitePreview.tickets.clear();
    this.sitePreview.sessions.clear();
    this.wsHub.closeAllSockets(4001, "Pairing token rotated");
    return fresh;
  }

  private writeRuntimeBridgeFile(port: number): void {
    const dbPath = this.orchestrator.db.path;
    if (!dbPath || dbPath === ":memory:") return;
    try {
      const dir = path.dirname(dbPath);
      mkdirSync(dir, { recursive: true });
      const filePath = path.join(dir, "runtime-bridge.json");
      writeFileSync(
        filePath,
        JSON.stringify({
          port,
          host: this.listenHost,
          pid: process.pid,
          startedAt: new Date().toISOString(),
        }),
        { encoding: "utf8", mode: 0o600 },
      );
      this.runtimeBridgeFilePath = filePath;
    } catch {
      // Non-fatal if filesystem is read-only
    }
  }

  private removeRuntimeBridgeFile(): void {
    if (!this.runtimeBridgeFilePath) return;
    try {
      rmSync(this.runtimeBridgeFilePath, { force: true });
    } catch {
      // Ignore cleanup errors
    } finally {
      this.runtimeBridgeFilePath = null;
    }
  }

  async getInfo(): Promise<HostBridgeInfo> {
    const port = this.boundPort || this.requestedPort;
    const detectedUrls = collectCandidateUrls(port);
    const lanUrls = this.publicUrl
      ? [this.publicUrl, ...detectedUrls.filter((u) => u !== this.publicUrl)]
      : detectedUrls;
    const primaryUrl = this.publicUrl ?? lanUrls[0] ?? `http://127.0.0.1:${port}`;
    const hostName = this.orchestrator.getHostName();
    const token = this.getToken();
    const environmentId = this.orchestrator.db.getOrCreateEnvironmentId();
    // Snapshot database-backed state before QR rendering can race host shutdown.
    const settings = {
      paused: this.isPaused(),
      adminPinConfigured: this.hasAdminPin(),
      authConfigured: this.orchestrator.db.hasAuthUsers(),
    };
    const pairingUrl = buildPairingUrl({ url: primaryUrl, token, name: hostName, environmentId });
    const qrDataUrl = await renderQrCodeDataUrl(pairingUrl);
    const connectUrl = normalizeVpsConnectUrl(primaryUrl);
    const connectQrDataUrl = this.mode === "vps" && connectUrl ? await renderQrCodeDataUrl(connectUrl) : null;

    return {
      port,
      hostName,
      lanUrls,
      token,
      pairingUrl,
      qrDataUrl,
      connectUrl,
      connectQrDataUrl,
      ...settings,
      environmentId,
      publicUrl: this.publicUrl,
    };
  }

  async start(): Promise<HostBridgeInfo> {
    if (this.httpServer) {
      return this.getInfo();
    }

    const server = http.createServer((req, res) => {
      void this.handleHttpRequest(req, res);
    });
    server.keepAliveTimeout = 65_000;
    server.headersTimeout = 66_000;

    this.wsHub.attach(server);

    const bindPort = async (port: number): Promise<number> =>
      new Promise((resolve, reject) => {
        const onError = (err: NodeJS.ErrnoException) => {
          server.removeListener("listening", onListening);
          reject(err);
        };
        const onListening = () => {
          server.removeListener("error", onError);
          const addr = server.address();
          resolve(typeof addr === "object" && addr ? addr.port : port);
        };
        server.once("error", onError);
        server.once("listening", onListening);
        server.listen(port, this.listenHost);
      });

    try {
      this.boundPort = await bindPort(this.requestedPort);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "EADDRINUSE" && this.requestedPort !== 0 && !this.failOnPortInUse) {
        this.boundPort = await bindPort(0);
      } else {
        throw err;
      }
    }

    this.httpServer = server;
    this.writeRuntimeBridgeFile(this.boundPort);
    return this.getInfo();
  }

  async stop(): Promise<void> {
    this.removeRuntimeBridgeFile();
    this.auth.clearTickets();
    this.sitePreview.tickets.clear();
    this.sitePreview.sessions.clear();
    this.wsHub.stop();

    if (this.httpServer) {
      const srv = this.httpServer;
      this.httpServer = null;
      srv.closeIdleConnections?.();
      srv.closeAllConnections?.();
      await Promise.race([
        new Promise<void>((resolve) => {
          srv.close(() => resolve());
        }),
        new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 1500);
          timer.unref?.();
        }),
      ]);
    }
  }

  private async handleHttpRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    applyBridgeCorsHeaders(req, res, this.publicOrigin);

    if (req.method === "OPTIONS") {
      res.writeHead(204, { "Cache-Control": "no-store" });
      res.end();
      return;
    }

    let url: URL;
    try {
      url = new URL(req.url ?? "/", "http://localhost");
    } catch {
      writeJson(res, 400, { error: "Malformed request URL" });
      return;
    }
    const pathname = url.pathname;
    const method = req.method ?? "GET";

    if (method === "GET" && pathname === "/health") {
      writeJson(res, 200, {
        ok: true,
        service: "sapbot-host-bridge",
        version: this.version,
        paused: this.healthPaused,
      });
      return;
    }

    const preAuthCtx: PreAuthRouteContext = {
      req,
      res,
      url,
      pathname,
      method,
      orchestrator: this.orchestrator,
      mode: this.mode,
      version: this.version,
      publicUrl: this.publicUrl,
      trustProxy: this.trustProxy,
      auth: this.auth,
      sitePreview: this.sitePreview,
      isPaused: () => this.isPaused(),
      getDescriptor: () => this.getDescriptor(),
    };

    try {
      if (handlePublicWebDashboardRoutes(preAuthCtx)) return;
      if (handlePublicA2ARoutes(preAuthCtx)) return;
      if (await handlePublicAuthRoutes(preAuthCtx)) return;
      if (await handlePublicWebhookRoutes(preAuthCtx)) return;
      if (await handlePublicSiteProxyRoutes(preAuthCtx)) return;

      const authContext = this.auth.authorizeHttpRequest(req, res);
      if (!authContext) {
        return;
      }

      if (this.isPaused()) {
        const hasAdminPinHeader =
          typeof req.headers["x-sapbot-admin-pin"] === "string" &&
          req.headers["x-sapbot-admin-pin"].trim().length > 0;
        const canBypassPause =
          (method === "POST" && pathname === "/api/bridge/pause") ||
          (method === "GET" &&
            pathname === "/api/info" &&
            hasAdminPinHeader &&
            (await this.auth.requireAdminPinHttp(req, res, "Inspect paused bridge info")));
        if (!canBypassPause) {
          if (!res.writableEnded) {
            const hostLabel = this.mode === "vps" ? "VPS host" : "host Mac";
            writeJson(res, 503, { error: `Mobile bridge is paused on the ${hostLabel}.` });
          }
          return;
        }
      }

      const ctx: RouteContext = {
        ...preAuthCtx,
        authContext,
        wsHub: this.wsHub,
        getInfo: () => this.getInfo(),
        setPaused: (paused) => this.setPaused(paused),
        rotateToken: () => this.rotateToken(),
      };

      const handlers = [
        handleAuthRoutes,
        handleAgentsThreadsRoutes,
        handleChannelsWorkflowsRoutes,
        handleProvidersVaultRoutes,
        handleRemoteDesktopRoutes,
        handleConnectorsMacNodeRoutes,
        handleProjectsIssuesRoutes,
        handleArtifactRoutes,
        handleDailyBriefRoutes,
        handleA2AAndPluginRoutes,
      ];
      for (const handler of handlers) {
        if (await handler(ctx)) {
          if (pathname === "/api/backup/full/restore" && res.statusCode === 200)
            this.healthPaused = this.isPaused();
          return;
        }
      }
      writeJson(res, 404, { error: "Not found" });
    } catch (err) {
      if (res.headersSent || res.writableEnded) {
        if (!res.destroyed) res.destroy();
        return;
      }
      if (err instanceof ZodError) {
        const summary = err.issues
          .map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`)
          .join("; ");
        writeJson(res, 400, { error: `Validation error: ${summary}` });
        return;
      }
      const message = err instanceof Error ? err.message : "Bad request";
      const lower = message.toLowerCase();
      const statusCode =
        message === "Request body too large"
          ? 413
          : lower.includes("disabled") ||
              lower.includes("approval required") ||
              lower.includes("denied") ||
              lower.includes("not active")
            ? 403
            : 400;
      writeJson(res, statusCode, { error: message });
    }
  }
}
