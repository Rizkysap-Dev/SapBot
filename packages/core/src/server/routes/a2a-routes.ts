import { buildA2AAgentCard, isA2AEnabled } from "../../services/a2a-protocol.js";
import { readJsonBody, writeJson } from "../http-helpers.js";
import type { PreAuthRouteContext, RouteContext } from "./route-context.js";

/** Serve public A2A discovery Agent Card (`GET /.well-known/agent.json`). */
export function handlePublicA2ARoutes(ctx: PreAuthRouteContext): boolean {
  if (ctx.method !== "GET" && ctx.method !== "HEAD") return false;
  if (ctx.pathname !== "/.well-known/agent.json") return false;
  if (!isA2AEnabled()) return false;

  const desc = ctx.getDescriptor();
  const baseUrl =
    ctx.publicUrl ||
    `http://${typeof ctx.req.headers.host === "string" && ctx.req.headers.host ? ctx.req.headers.host : "127.0.0.1"}`;
  const card = buildA2AAgentCard({
    hostName: desc.name,
    baseUrl,
    version: desc.version,
    agents: ctx.orchestrator.listAgents(),
  });
  writeJson(ctx.res, 200, card);
  return true;
}

/** Handle authenticated A2A JSON-RPC (`POST /api/a2a`) and User Plugin Loader routes (`/api/plugins*`). */
export async function handleA2AAndPluginRoutes(ctx: RouteContext): Promise<boolean> {
  const { req, res, pathname, method, orchestrator } = ctx;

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
    const response = await orchestrator.handleA2AJsonRpc(body);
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
    const snapshot = orchestrator.reloadUserPlugins();
    writeJson(res, 200, {
      userPlugins: snapshot,
      lifecyclePlugins: orchestrator.hooks.listPlugins(),
    });
    return true;
  }

  return false;
}
