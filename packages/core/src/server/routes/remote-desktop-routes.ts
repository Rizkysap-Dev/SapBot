import { randomBytes } from "node:crypto";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  BrowserActionInputSchema,
  BrowserViewerInputSchema,
  ComputerUseActionInputSchema,
  CreateBrowserProxyInputSchema,
  CreateHostedSiteInputSchema,
  RemoteDesktopInputSchema,
  RemoteDesktopTargetSchema,
  VoiceTranscribeInputSchema,
} from "@sapbot/contracts";
import { z } from "zod";
import {
  decodeRouteParam,
  isHttpsRequest,
  isSafeHostedSitePath,
  pruneRateMap,
  readJsonBody,
  writeJson,
} from "../http-helpers.js";
import { MAX_RD_SESSIONS } from "../ws-hub.js";
import type { PreAuthRouteContext, RouteContext } from "./route-context.js";

const BrowserTakeoverBodySchema = z.object({
  enabled: z.boolean(),
  tabId: z.string().optional(),
});
const BrowserTabBodySchema = z.object({
  tabId: z.string().optional(),
});
const ToggleEnabledBodySchema = z.object({ enabled: z.boolean() });
const VoiceSpeakBodySchema = z.object({ text: z.string().trim().min(1) });
const CreateRemoteDesktopSessionBodySchema = z.object({
  clientName: z.string().trim().min(1).max(120).optional(),
  displayId: z.string().min(1).optional(),
  fps: z.number().min(1).max(30).optional(),
  maxWidth: z.number().int().min(320).max(3840).optional(),
  target: RemoteDesktopTargetSchema.optional(),
});
const SelectRemoteDesktopDisplayBodySchema = z.object({
  displayId: z.string().trim().min(1),
  target: RemoteDesktopTargetSchema.optional(),
});

/** Handle hosted-site reverse proxy requests with ticket, cookie, or Bearer authentication. */
export async function handlePublicSiteProxyRoutes(ctx: PreAuthRouteContext): Promise<boolean> {
  const { req, res, url, pathname, method, orchestrator, auth, sitePreview } = ctx;

  const siteProxyMatch = pathname.match(/^\/api\/sites\/([^/]+)\/proxy(\/.*)?$/);
  if (!siteProxyMatch || (method !== "GET" && method !== "HEAD")) {
    return false;
  }

  if (ctx.isPaused()) {
    const hostLabel = ctx.mode === "vps" ? "VPS host" : "host Mac";
    writeJson(res, 503, { error: `Mobile bridge is paused on the ${hostLabel}.` });
    return true;
  }

  let siteId: string;
  try {
    siteId = decodeRouteParam(siteProxyMatch[1], "siteId");
  } catch (err) {
    writeJson(res, 400, { error: err instanceof Error ? err.message : "Invalid siteId" });
    return true;
  }

  const rawSubPath = siteProxyMatch[2] || "/";
  const now = Date.now();
  pruneRateMap(sitePreview.tickets, (entry) => entry.expiresAt <= now);
  pruneRateMap(sitePreview.sessions, (entry) => entry.expiresAt <= now);

  const ticketParam = url.searchParams.get("ticket")?.trim() ?? "";
  if (ticketParam) {
    const ticketEntry = sitePreview.tickets.get(ticketParam);
    if (!ticketEntry || ticketEntry.siteId !== siteId || ticketEntry.expiresAt <= now) {
      writeJson(res, 403, { error: "Invalid or expired hosted site preview ticket." });
      return true;
    }
    sitePreview.tickets.delete(ticketParam);
    const sessionId = randomBytes(24).toString("hex");
    sitePreview.sessions.set(sessionId, { siteId, expiresAt: now + 30 * 60_000 });
    const cleanLocation = `/api/sites/${encodeURIComponent(siteId)}/proxy${rawSubPath.startsWith("/") ? rawSubPath : `/${rawSubPath}`}`;
    const secureAttr = isHttpsRequest(req, ctx.trustProxy, ctx.publicUrl) ? "; Secure" : "";
    res.writeHead(302, {
      Location: cleanLocation,
      "Set-Cookie": `sapbot_site_preview=${sessionId}; Path=/api/sites/${encodeURIComponent(siteId)}/proxy; HttpOnly; SameSite=Lax${secureAttr}; Max-Age=1800`,
      "Cache-Control": "no-store",
    });
    res.end();
    return true;
  }

  const cookieHeader = typeof req.headers.cookie === "string" ? req.headers.cookie : "";
  const cookieSessionMatch = cookieHeader.match(/(?:^|;\s*)sapbot_site_preview=([a-f0-9]+)/i);
  const cookieSessionId = cookieSessionMatch?.[1] ?? "";
  const sessionEntry = cookieSessionId ? sitePreview.sessions.get(cookieSessionId) : undefined;
  const hasCookieAccess = Boolean(
    sessionEntry && sessionEntry.siteId === siteId && sessionEntry.expiresAt > now,
  );
  if (!hasCookieAccess) {
    const authContext = auth.authorizeHttpRequest(req, res);
    if (!authContext) {
      return true;
    }
  }

  const site = orchestrator.listHostedSites().find((item) => item.id === siteId);
  if (!site) {
    writeJson(res, 404, { error: "Hosted site not found." });
    return true;
  }
  if (site.status !== "running") {
    writeJson(res, 503, { error: "Hosted site is stopped. Start it first to preview." });
    return true;
  }
  if (rawSubPath === "/" && !pathname.endsWith("/")) {
    res.writeHead(301, {
      Location: `${pathname}/${url.search}`,
    });
    res.end();
    return true;
  }

  const listenPort = orchestrator.hostedSites.getListeningPort(site.id) ?? site.localPort;
  const targetUrl = `http://127.0.0.1:${listenPort}${rawSubPath}${url.search}`;
  try {
    const upstream = await fetch(targetUrl, {
      method,
      signal: AbortSignal.timeout(30_000),
    });
    const contentType = upstream.headers.get("content-type") ?? "application/octet-stream";
    const outHeaders: Record<string, string> = {
      "Content-Type": contentType,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    };
    const upstreamCsp = upstream.headers.get("content-security-policy");
    if (upstreamCsp) {
      outHeaders["Content-Security-Policy"] = upstreamCsp;
    } else {
      const mimeBase = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
      if (mimeBase === "image/svg+xml") {
        outHeaders["Content-Security-Policy"] = "sandbox";
      } else if (mimeBase === "text/html" || mimeBase === "application/xhtml+xml") {
        outHeaders["Content-Security-Policy"] = "sandbox allow-scripts allow-forms allow-popups";
      }
    }
    const contentLength = upstream.headers.get("content-length");
    if (contentLength && /^\d+$/.test(contentLength)) {
      outHeaders["Content-Length"] = contentLength;
    }
    res.writeHead(upstream.status, outHeaders);
    if (method === "HEAD" || !upstream.body) {
      await upstream.body?.cancel().catch(() => {});
      res.end();
    } else {
      await pipeline(Readable.fromWeb(upstream.body as never), res);
    }
  } catch (err) {
    if (!res.headersSent) {
      writeJson(res, 502, {
        error: `Failed to reach hosted site on host loopback: ${err instanceof Error ? err.message : String(err)}`,
      });
    } else {
      res.destroy();
    }
  }
  return true;
}

/** Handle Remote Desktop, Browser control/proxies, Computer Use, Voice, and Hosted Sites routes. */
export async function handleRemoteDesktopRoutes(ctx: RouteContext): Promise<boolean> {
  const { req, res, url, pathname, method, orchestrator, auth, wsHub, sitePreview } = ctx;

  if (pathname === "/api/browser/state" && method === "GET") {
    const state = await orchestrator.getBrowserState();
    writeJson(res, 200, { state });
    return true;
  }

  if (pathname === "/api/browser/action" && method === "POST") {
    const parsed = BrowserActionInputSchema.parse(await readJsonBody(req));
    if (
      !(await auth.requireAdminPinHttp(req, res, `Execute browser action ${parsed.action}`, {
        tier: "standard",
      }))
    ) {
      return true;
    }
    const result = await orchestrator.executeBrowserAction(parsed);
    writeJson(res, 200, result);
    return true;
  }

  if (pathname === "/api/browser/takeover" && method === "POST") {
    const parsed = BrowserTakeoverBodySchema.parse(await readJsonBody(req));
    if (
      !(await auth.requireAdminPinHttp(req, res, `Set browser takeover enabled=${parsed.enabled}`, {
        tier: "standard",
      }))
    ) {
      return true;
    }
    const state = await orchestrator.setBrowserTakeover(parsed.enabled, parsed.tabId);
    writeJson(res, 200, { state });
    return true;
  }

  if (pathname === "/api/browser/recorder/start" && method === "POST") {
    const parsed = BrowserTabBodySchema.parse(await readJsonBody(req));
    if (!(await auth.requireAdminPinHttp(req, res, "Start browser recorder", { tier: "daily" }))) {
      return true;
    }
    const state = await orchestrator.startBrowserRecorder(parsed.tabId);
    writeJson(res, 200, { state });
    return true;
  }

  if (pathname === "/api/browser/recorder/stop" && method === "POST") {
    const parsed = BrowserTabBodySchema.parse(await readJsonBody(req));
    if (!(await auth.requireAdminPinHttp(req, res, "Stop browser recorder", { tier: "daily" }))) {
      return true;
    }
    const result = await orchestrator.stopBrowserRecorder(parsed.tabId);
    writeJson(res, 200, result);
    return true;
  }

  if (pathname === "/api/browser/frame" && method === "GET") {
    const tabId = url.searchParams.get("tabId") || undefined;
    const qualityRaw = url.searchParams.get("quality");
    const quality =
      qualityRaw !== null && qualityRaw.trim() !== "" && Number.isFinite(Number(qualityRaw))
        ? Number(qualityRaw)
        : undefined;
    const frame = await orchestrator.captureBrowserFrame(
      tabId,
      quality !== undefined ? { quality } : undefined,
    );
    writeJson(res, 200, frame);
    return true;
  }

  if (pathname === "/api/browser/input" && method === "POST") {
    const parsed = BrowserViewerInputSchema.parse(await readJsonBody(req));
    if (
      !(await auth.requireAdminPinHttp(req, res, `Dispatch browser viewer ${parsed.type} input`, {
        tier: "daily",
      }))
    ) {
      return true;
    }
    const result = await orchestrator.dispatchBrowserInput(parsed);
    writeJson(res, 200, result);
    return true;
  }

  if (pathname === "/api/browser/proxies") {
    if (method === "GET") {
      writeJson(res, 200, { proxies: orchestrator.listBrowserProxies() });
      return true;
    }
    if (method === "POST") {
      const parsed = CreateBrowserProxyInputSchema.parse(await readJsonBody(req));
      if (
        !(await auth.requireAdminPinHttp(req, res, `Create browser proxy "${parsed.name}"`, {
          tier: "standard",
        }))
      ) {
        return true;
      }
      const proxy = orchestrator.createBrowserProxy(parsed);
      writeJson(res, 201, { proxy });
      return true;
    }
  }

  const browserProxyToggleMatch = pathname.match(/^\/api\/browser\/proxies\/([^/]+)\/toggle$/);
  if (browserProxyToggleMatch && method === "PATCH") {
    const id = decodeRouteParam(browserProxyToggleMatch[1], "proxyId");
    const body = ToggleEnabledBodySchema.parse(await readJsonBody(req));
    if (!(await auth.requireAdminPinHttp(req, res, `Toggle browser proxy "${id}"`, { tier: "standard" }))) {
      return true;
    }
    const proxy = orchestrator.toggleBrowserProxy(id, body.enabled);
    writeJson(res, proxy ? 200 : 404, { proxy });
    return true;
  }

  const browserProxyDeleteMatch = pathname.match(/^\/api\/browser\/proxies\/([^/]+)$/);
  if (browserProxyDeleteMatch && method === "DELETE") {
    const id = decodeRouteParam(browserProxyDeleteMatch[1], "proxyId");
    if (!(await auth.requireAdminPinHttp(req, res, `Delete browser proxy "${id}"`, { tier: "standard" }))) {
      return true;
    }
    const deleted = orchestrator.deleteBrowserProxy(id);
    writeJson(res, deleted ? 200 : 404, { deleted });
    return true;
  }

  if (pathname === "/api/voice/status" && method === "GET") {
    const status = await orchestrator.getVoiceStatus();
    writeJson(res, 200, status);
    return true;
  }

  if (pathname === "/api/voice/speak" && method === "POST") {
    const body = VoiceSpeakBodySchema.parse(await readJsonBody(req));
    const result = await orchestrator.speakText(body.text);
    writeJson(res, 200, result);
    return true;
  }

  if (pathname === "/api/voice/synthesize" && method === "POST") {
    const body = VoiceSpeakBodySchema.parse(await readJsonBody(req));
    const result = await orchestrator.synthesizeSpeechAudio(body.text);
    writeJson(res, 200, result);
    return true;
  }

  if (pathname === "/api/voice/stop" && method === "POST") {
    const result = orchestrator.stopSpeaking();
    writeJson(res, 200, result);
    return true;
  }

  if (pathname === "/api/voice/transcribe" && method === "POST") {
    const body = VoiceTranscribeInputSchema.parse(await readJsonBody(req, 12 * 1024 * 1024));
    const result = await orchestrator.transcribeAudio(body);
    writeJson(res, 200, result);
    return true;
  }

  if (pathname === "/api/voice/realtime/sessions") {
    if (method === "GET") {
      writeJson(res, 200, { sessions: orchestrator.listRealtimeVoiceSessions() });
      return true;
    }
    if (method === "POST") {
      const body = z
        .object({
          agentId: z.string().trim().min(1),
          threadId: z.string().nullable().optional(),
          bargeInEnabled: z.boolean().optional(),
          vadThreshold: z.number().min(0.005).max(0.5).optional(),
          sampleRateHz: z.number().int().min(8000).max(48000).optional(),
        })
        .parse(await readJsonBody(req));
      const session = orchestrator.startRealtimeVoiceSession(body);
      writeJson(res, 201, { session });
      return true;
    }
  }

  const realtimeBargeMatch = pathname.match(/^\/api\/voice\/realtime\/sessions\/([^/]+)\/barge-in$/);
  if (realtimeBargeMatch && method === "POST") {
    const sessionId = decodeRouteParam(realtimeBargeMatch[1], "sessionId");
    const session = orchestrator.triggerVoiceBargeIn(sessionId);
    if (!session) {
      writeJson(res, 404, { error: "Realtime voice session not found." });
      return true;
    }
    writeJson(res, 200, { session });
    return true;
  }

  const realtimeSessionMatch = pathname.match(/^\/api\/voice\/realtime\/sessions\/([^/]+)$/);
  if (realtimeSessionMatch) {
    const sessionId = decodeRouteParam(realtimeSessionMatch[1], "sessionId");
    if (method === "GET") {
      const session = orchestrator.getRealtimeVoiceSession(sessionId);
      if (!session) {
        writeJson(res, 404, { error: "Realtime voice session not found." });
        return true;
      }
      writeJson(res, 200, { session });
      return true;
    }
    if (method === "DELETE") {
      const closed = orchestrator.closeRealtimeVoiceSession(sessionId);
      writeJson(res, closed ? 200 : 404, { closed });
      return true;
    }
  }

  if (pathname === "/api/sites" && method === "GET") {
    writeJson(res, 200, { sites: orchestrator.listHostedSites() });
    return true;
  }

  if (pathname === "/api/sites" && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Publish hosted site", { tier: "standard" }))) {
      return true;
    }
    const parsed = CreateHostedSiteInputSchema.parse(await readJsonBody(req));
    const agentWorkspaces = orchestrator.listAgents().map((item) => item.workspacePath);
    if (
      !isSafeHostedSitePath(
        parsed.directoryPath,
        orchestrator.workspaceManager.baseRoot,
        orchestrator.workspaceManager.sharedRoot,
        agentWorkspaces,
      )
    ) {
      writeJson(res, 403, {
        error:
          "Hosted site directory must be inside a SapBot workspace and cannot expose sensitive host folders.",
      });
      return true;
    }
    const site = await orchestrator.createHostedSite(parsed);
    writeJson(res, 201, { site });
    return true;
  }

  const siteStartMatch = pathname.match(/^\/api\/sites\/([^/]+)\/start$/);
  if (siteStartMatch && method === "POST") {
    const id = decodeRouteParam(siteStartMatch[1], "siteId");
    if (!(await auth.requireAdminPinHttp(req, res, `Start hosted site "${id}"`, { tier: "standard" }))) {
      return true;
    }
    const site = await orchestrator.startHostedSite(id);
    writeJson(res, site ? 200 : 404, { site });
    return true;
  }

  const siteStopMatch = pathname.match(/^\/api\/sites\/([^/]+)\/stop$/);
  if (siteStopMatch && method === "POST") {
    const id = decodeRouteParam(siteStopMatch[1], "siteId");
    if (!(await auth.requireAdminPinHttp(req, res, `Stop hosted site "${id}"`, { tier: "standard" }))) {
      return true;
    }
    const site = await orchestrator.stopHostedSite(id);
    writeJson(res, site ? 200 : 404, { site });
    return true;
  }

  const siteTicketMatch = pathname.match(/^\/api\/sites\/([^/]+)\/preview-ticket$/);
  if (siteTicketMatch && method === "POST") {
    const id = decodeRouteParam(siteTicketMatch[1], "siteId");
    const site = orchestrator.listHostedSites().find((item) => item.id === id);
    if (!site) {
      writeJson(res, 404, { error: "Hosted site not found." });
      return true;
    }
    const now = Date.now();
    pruneRateMap(sitePreview.tickets, (entry) => entry.expiresAt <= now);
    const ticket = randomBytes(24).toString("hex");
    sitePreview.tickets.set(ticket, { siteId: id, expiresAt: now + 60_000 });
    writeJson(res, 200, {
      ticket,
      previewPath: `/api/sites/${encodeURIComponent(id)}/proxy/?ticket=${ticket}`,
    });
    return true;
  }

  const siteDelMatch = pathname.match(/^\/api\/sites\/([^/]+)$/);
  if (siteDelMatch && method === "DELETE") {
    const id = decodeRouteParam(siteDelMatch[1], "siteId");
    if (!(await auth.requireAdminPinHttp(req, res, `Delete hosted site "${id}"`, { tier: "standard" }))) {
      return true;
    }
    const deleted = await orchestrator.deleteHostedSite(id);
    writeJson(res, deleted ? 200 : 404, { deleted });
    return true;
  }

  if (pathname === "/api/remote-desktop/status" && method === "GET") {
    if (!(await auth.requireAdminPinHttp(req, res, "Inspect Remote Desktop status", { tier: "daily" }))) {
      return true;
    }
    const rawTarget = url.searchParams.get("target") ?? undefined;
    const target = rawTarget ? RemoteDesktopTargetSchema.parse(rawTarget) : undefined;
    const status = await orchestrator.getRemoteDesktopStatus(target);
    writeJson(res, 200, status);
    return true;
  }

  if (pathname === "/api/remote-desktop/sessions" && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Create Remote Desktop session", { tier: "standard" }))) {
      return true;
    }
    const releaseSlot = orchestrator.remoteDesktop.reserveSessionSlot(MAX_RD_SESSIONS);
    if (!releaseSlot) {
      writeJson(res, 429, { error: "Maximum concurrent Remote Desktop sessions reached." });
      return true;
    }
    try {
      const body = CreateRemoteDesktopSessionBodySchema.parse(await readJsonBody(req));
      const resolvedTarget = orchestrator.resolveRemoteDesktopTarget(body.target);
      const session = await orchestrator.createRemoteDesktopSession({
        ...body,
        // On local Mac hosts, preserve host approval prompt even when Admin PIN is configured.
        // On headless VPS ("vps") or Mac Node relay ("mac-node"), verified Admin PIN can skip approval.
        skipApproval: auth.hasAdminPin() && (orchestrator.mode === "vps" || resolvedTarget === "mac-node"),
      });
      writeJson(res, 201, { session });
    } finally {
      releaseSlot();
    }
    return true;
  }

  const rdDisplayMatch = pathname.match(/^\/api\/remote-desktop\/sessions\/([^/]+)\/display$/);
  if (rdDisplayMatch && method === "POST") {
    const id = decodeRouteParam(rdDisplayMatch[1], "sessionId");
    if (
      !(await auth.requireAdminPinHttp(req, res, `Select Remote Desktop display on session "${id}"`, {
        tier: "daily",
      }))
    ) {
      return true;
    }
    const body = SelectRemoteDesktopDisplayBodySchema.parse(await readJsonBody(req));
    const session = await orchestrator.selectRemoteDesktopDisplay(id, body.displayId, body.target);
    writeJson(res, session ? 200 : 404, { session });
    return true;
  }

  const rdSessionDelMatch = pathname.match(/^\/api\/remote-desktop\/sessions\/([^/]+)$/);
  if (rdSessionDelMatch && method === "DELETE") {
    const id = decodeRouteParam(rdSessionDelMatch[1], "sessionId");
    if (
      !(await auth.requireAdminPinHttp(req, res, `Close Remote Desktop session "${id}"`, { tier: "daily" }))
    ) {
      return true;
    }
    wsHub.clearOrphanCleanupTimer(id);
    const session = orchestrator.closeRemoteDesktopSession(id);
    writeJson(res, session ? 200 : 404, { session });
    return true;
  }

  if (pathname === "/api/remote-desktop/frame" && method === "GET") {
    if (!(await auth.requireAdminPinHttp(req, res, "Capture Remote Desktop frame", { tier: "daily" }))) {
      return true;
    }
    const sessionId = url.searchParams.get("sessionId") ?? undefined;
    const displayId = url.searchParams.get("displayId") ?? undefined;
    const rawTarget = url.searchParams.get("target") ?? undefined;
    const target = rawTarget ? RemoteDesktopTargetSchema.parse(rawTarget) : undefined;
    const rawWidth = Number(url.searchParams.get("maxWidth") ?? 1280);
    const maxWidth = Number.isFinite(rawWidth) && rawWidth > 0 ? rawWidth : 1280;
    const format = url.searchParams.get("format") ?? "jpeg";
    const frame = await orchestrator.captureRemoteDesktopFrame({
      displayId,
      maxWidth,
      sessionId,
      target,
    });

    if (format === "json") {
      writeJson(res, 200, { frame });
      return true;
    }

    const buf = Buffer.from(frame.imageBase64, "base64");
    res.writeHead(200, {
      "Content-Type": "image/jpeg",
      "Content-Length": String(buf.byteLength),
      "Cache-Control": "no-store",
      "X-Display-Id": frame.displayId,
      "X-Screen-Width": String(frame.width),
      "X-Screen-Height": String(frame.height),
    });
    res.end(buf);
    return true;
  }

  if (pathname === "/api/remote-desktop/input" && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Dispatch Remote Desktop input", { tier: "daily" }))) {
      return true;
    }
    const parsed = RemoteDesktopInputSchema.parse(await readJsonBody(req));
    const result = await orchestrator.dispatchRemoteDesktopInput(parsed);
    writeJson(res, 200, { result });
    return true;
  }

  if (pathname === "/api/computer-use/status") {
    if (method === "GET") {
      writeJson(res, 200, orchestrator.getComputerUseStatus());
      return true;
    }
    if (method === "PATCH") {
      const body = ToggleEnabledBodySchema.parse(await readJsonBody(req));
      if (
        !(await auth.requireAdminPinHttp(req, res, `Set Computer Use enabled=${body.enabled}`, {
          tier: "sensitive",
        }))
      ) {
        return true;
      }
      writeJson(res, 200, orchestrator.setComputerUseEnabled(body.enabled));
      return true;
    }
  }

  if (pathname === "/api/computer-use/action" && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Execute Computer Use action", { tier: "sensitive" }))) {
      return true;
    }
    const parsed = ComputerUseActionInputSchema.parse(await readJsonBody(req));
    const result = await orchestrator.executeComputerUseAction(parsed);
    writeJson(res, 200, result);
    return true;
  }

  return false;
}
