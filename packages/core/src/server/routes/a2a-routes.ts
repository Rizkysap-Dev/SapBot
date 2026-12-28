import { buildA2AAgentCard, isA2AEnabled, isPublicA2ASkillsEnabled } from "../../services/a2a-protocol.js";
import { readJsonBody, writeJson } from "../http-helpers.js";
import type { PreAuthRouteContext, RouteContext } from "./route-context.js";

function resolveRequestBaseUrl(
  publicUrl: string | null | undefined,
  headers: Record<string, string | string[] | undefined>,
): string {
  if (publicUrl?.trim()) {
    return publicUrl.trim().replace(/\/+$/, "");
  }
  const forwardedProto =
    typeof headers["x-forwarded-proto"] === "string"
      ? headers["x-forwarded-proto"].split(",")[0]?.trim().toLowerCase()
      : "";
  const proto = forwardedProto === "https" ? "https" : "http";
  const host = typeof headers.host === "string" && headers.host.trim() ? headers.host.trim() : "127.0.0.1";
  return `${proto}://${host}`;
}

/** Serve public A2A discovery Agent Card (`GET/HEAD /.well-known/agent.json`). */
export function handlePublicA2ARoutes(ctx: PreAuthRouteContext): boolean {
  if (ctx.method !== "GET" && ctx.method !== "HEAD") return false;
  if (ctx.pathname !== "/.well-known/agent.json") return false;
  if (!isA2AEnabled()) return false;

  const desc = ctx.getDescriptor();
  const baseUrl = resolveRequestBaseUrl(ctx.publicUrl, ctx.req.headers);
  const card = buildA2AAgentCard({
    hostName: desc.name,
    baseUrl,
    version: desc.version,
    agents: ctx.orchestrator.listAgents(),
    includeSkills: isPublicA2ASkillsEnabled(),
  });
  const payload = JSON.stringify(card);
  ctx.res.writeHead(200, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": String(Buffer.byteLength(payload)),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  ctx.res.end(ctx.method === "HEAD" ? undefined : payload);
  return true;
}

/** Handle authenticated A2A JSON-RPC (`POST /api/a2a`) and User Plugin Loader routes (`/api/plugins*`). */
export async function handleA2AAndPluginRoutes(ctx: RouteContext): Promise<boolean> {
  const { req, res, pathname, method, orchestrator, auth } = ctx;

  if (pathname === "/api/a2a" && method === "POST") {
    if (!isA2AEnabled()) {
      writeJson(res, 404, { error: "A2A protocol is disabled on this host." });
      return true;
    }
    let body: unknown;
    try {
      body = await readJsonBody(req);
    } catch {
      writeJson(res, 200, {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Parse error: invalid JSON body." },
      });
      return true;
    }
    const baseUrl = resolveRequestBaseUrl(ctx.publicUrl, req.headers);
    const response = await orchestrator.handleA2AJsonRpc(body, { baseUrl });
    writeJson(res, 200, response);
    return true;
  }

  if (pathname === "/api/plugins" && method === "GET") {
    writeJson(res, 200, {
      userPlugins: orchestrator.listUserPlugins(),
      lifecyclePlugins: orchestrator.hooks.listPlugins(),
    });
    return true;
  }

  if (pathname === "/api/plugins/reload" && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Reload user plugins", { tier: "sensitive" }))) {
      return true;
    }
    const snapshot = orchestrator.reloadUserPlugins();
    writeJson(res, 200, {
      userPlugins: snapshot,
      lifecyclePlugins: orchestrator.hooks.listPlugins(),
    });
    return true;
  }

  return false;
}
