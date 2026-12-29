import {
  CallMcpToolInputSchema,
  CapabilityKindSchema,
  CompleteConnectorOAuthInputSchema,
  CompleteMcpOAuthInputSchema,
  CreateMcpServerInputSchema,
  CreateMessagingBridgeInputSchema,
  GoogleWorkspaceConfigInputSchema,
  LinkedInConfigInputSchema,
  MacAutomationTargetSchema,
  StartConnectorOAuthInputSchema,
  StartMcpOAuthInputSchema,
  UnlockBitwardenInputSchema,
  UpdateMcpServerInputSchema,
  UpsertCapabilityGovernanceInputSchema,
} from "@sapbot/contracts";
import { z } from "zod";
import { decodeRouteParam, readJsonBody, writeJson } from "../http-helpers.js";
import type { RouteContext } from "./route-context.js";

const ToggleEnabledBodySchema = z.object({ enabled: z.boolean() });
const TestBridgeBodySchema = z.object({ text: z.string().max(4000).optional() });

/** Handle connectors, MCP servers, messaging bridges, Mac automation, and Mac Node routes. */
export async function handleConnectorsMacNodeRoutes(ctx: RouteContext): Promise<boolean> {
  const { req, res, url, pathname, method, orchestrator, auth, authContext } = ctx;

  if (pathname === "/api/mcp/servers" && method === "GET") {
    writeJson(res, 200, { servers: orchestrator.listMcpServers() });
    return true;
  }

  if (pathname === "/api/mcp/servers" && method === "POST") {
    const parsed = CreateMcpServerInputSchema.parse(await readJsonBody(req));
    if (
      !(await auth.requireAdminPinHttp(req, res, `Create MCP server "${parsed.name}"`, { tier: "standard" }))
    ) {
      return true;
    }
    const server = await orchestrator.createMcpServer(parsed);
    writeJson(res, 201, { server });
    return true;
  }

  if (pathname === "/api/mcp/call" && method === "POST") {
    const parsed = CallMcpToolInputSchema.parse(await readJsonBody(req));
    if (
      !(await auth.requireAdminPinHttp(req, res, `Call MCP tool ${parsed.serverId}/${parsed.toolName}`, {
        tier: "standard",
      }))
    ) {
      return true;
    }
    const result = await orchestrator.callMcpTool(parsed);
    writeJson(res, 200, result);
    return true;
  }

  if (pathname === "/api/mcp/registry/search" && method === "GET") {
    const q = url.searchParams.get("q") ?? undefined;
    const cursor = url.searchParams.get("cursor") ?? undefined;
    const limitRaw = url.searchParams.get("limit");
    const limit = limitRaw ? Number(limitRaw) : undefined;
    const result = await orchestrator.searchOfficialMcpRegistry({
      query: q,
      cursor,
      limit: Number.isFinite(limit) ? limit : undefined,
    });
    writeJson(res, 200, result);
    return true;
  }

  const mcpToolToggleMatch = pathname.match(/^\/api\/mcp\/servers\/([^/]+)\/tools\/toggle$/);
  if (mcpToolToggleMatch && method === "PATCH") {
    const id = decodeRouteParam(mcpToolToggleMatch[1], "serverId");
    const body = z
      .object({ toolName: z.string().min(1), enabled: z.boolean() })
      .parse(await readJsonBody(req));
    if (
      !(await auth.requireAdminPinHttp(req, res, `Toggle MCP tool "${body.toolName}" on "${id}"`, {
        tier: "daily",
      }))
    ) {
      return true;
    }
    const server = orchestrator.toggleMcpServerTool(id, body.toolName, body.enabled);
    writeJson(res, server ? 200 : 404, { server });
    return true;
  }

  const mcpToggleMatch = pathname.match(/^\/api\/mcp\/servers\/([^/]+)\/toggle$/);
  if (mcpToggleMatch && method === "PATCH") {
    const id = decodeRouteParam(mcpToggleMatch[1], "serverId");
    const body = ToggleEnabledBodySchema.parse(await readJsonBody(req));
    if (!(await auth.requireAdminPinHttp(req, res, `Toggle MCP server "${id}"`, { tier: "daily" }))) {
      return true;
    }
    const server = await orchestrator.toggleMcpServer(id, body.enabled);
    writeJson(res, server ? 200 : 404, { server });
    return true;
  }

  const mcpUpdateMatch = pathname.match(/^\/api\/mcp\/servers\/([^/]+)$/);
  if (mcpUpdateMatch && method === "PATCH") {
    const id = decodeRouteParam(mcpUpdateMatch[1], "serverId");
    const rawBody = await readJsonBody(req);
    const bodyObj =
      rawBody && typeof rawBody === "object" && !Array.isArray(rawBody)
        ? (rawBody as Record<string, unknown>)
        : {};
    const parsed = UpdateMcpServerInputSchema.parse({ ...bodyObj, id });
    if (!(await auth.requireAdminPinHttp(req, res, `Update MCP server "${id}"`, { tier: "standard" }))) {
      return true;
    }
    const server = await orchestrator.updateMcpServer(parsed);
    writeJson(res, server ? 200 : 404, { server });
    return true;
  }

  const mcpProbeMatch = pathname.match(/^\/api\/mcp\/servers\/([^/]+)\/probe$/);
  if (mcpProbeMatch && method === "POST") {
    const id = decodeRouteParam(mcpProbeMatch[1], "serverId");
    if (!(await auth.requireAdminPinHttp(req, res, `Probe MCP server "${id}"`, { tier: "daily" }))) {
      return true;
    }
    const server = await orchestrator.probeMcpServer(id);
    writeJson(res, server ? 200 : 404, { server });
    return true;
  }

  const mcpOAuthStartMatch = pathname.match(/^\/api\/mcp\/servers\/([^/]+)\/oauth\/start$/);
  if (mcpOAuthStartMatch && method === "POST") {
    const id = decodeRouteParam(mcpOAuthStartMatch[1], "serverId");
    if (
      !(await auth.requireAdminPinHttp(req, res, `Start OAuth for MCP server "${id}"`, { tier: "standard" }))
    ) {
      return true;
    }
    let rawBody: Record<string, unknown> = {};
    try {
      const parsedBody = await readJsonBody(req);
      if (parsedBody && typeof parsedBody === "object" && !Array.isArray(parsedBody)) {
        rawBody = parsedBody as Record<string, unknown>;
      }
    } catch {
      // Optional JSON body
    }
    const parsed = StartMcpOAuthInputSchema.parse({ ...rawBody, serverId: id });
    const publicBase = ctx.publicUrl?.trim().replace(/\/+$/, "");
    const fallbackRedirectUri =
      !parsed.redirectUri && publicBase && (ctx.mode === "vps" || publicBase.startsWith("https://"))
        ? `${publicBase}/api/mcp/oauth/callback`
        : undefined;
    const flow = await orchestrator.startMcpOAuth({
      ...parsed,
      redirectUri: parsed.redirectUri ?? fallbackRedirectUri,
    });
    writeJson(res, 200, { flow });
    return true;
  }

  const mcpOAuthFlowMatch = pathname.match(/^\/api\/mcp\/oauth\/flows\/([^/]+)$/);
  if (mcpOAuthFlowMatch && method === "GET") {
    const flowId = decodeRouteParam(mcpOAuthFlowMatch[1], "flowId");
    const flow = orchestrator.getMcpOAuthFlow(flowId);
    writeJson(res, flow ? 200 : 404, { flow });
    return true;
  }

  const mcpOAuthCancelMatch = pathname.match(/^\/api\/mcp\/oauth\/flows\/([^/]+)\/cancel$/);
  if (mcpOAuthCancelMatch && method === "POST") {
    const flowId = decodeRouteParam(mcpOAuthCancelMatch[1], "flowId");
    const flow = orchestrator.cancelMcpOAuth(flowId);
    writeJson(res, flow ? 200 : 404, { flow });
    return true;
  }

  if (pathname === "/api/mcp/oauth/complete" && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Complete MCP OAuth sign-in", { tier: "standard" }))) {
      return true;
    }
    const parsed = CompleteMcpOAuthInputSchema.parse(await readJsonBody(req));
    const result = await orchestrator.completeMcpOAuth(parsed);
    writeJson(res, 200, result);
    return true;
  }

  const mcpOAuthDisconnectMatch = pathname.match(/^\/api\/mcp\/servers\/([^/]+)\/oauth\/disconnect$/);
  if (mcpOAuthDisconnectMatch && method === "POST") {
    const id = decodeRouteParam(mcpOAuthDisconnectMatch[1], "serverId");
    if (
      !(await auth.requireAdminPinHttp(req, res, `Disconnect OAuth for MCP server "${id}"`, {
        tier: "standard",
      }))
    ) {
      return true;
    }
    const server = await orchestrator.disconnectMcpOAuth(id);
    writeJson(res, server ? 200 : 404, { server });
    return true;
  }

  const mcpDeleteMatch = pathname.match(/^\/api\/mcp\/servers\/([^/]+)$/);
  if (mcpDeleteMatch && method === "DELETE") {
    const id = decodeRouteParam(mcpDeleteMatch[1], "serverId");
    if (!(await auth.requireAdminPinHttp(req, res, `Delete MCP server "${id}"`, { tier: "standard" }))) {
      return true;
    }
    const deleted = orchestrator.deleteMcpServer(id);
    writeJson(res, deleted ? 200 : 404, { deleted });
    return true;
  }

  if (pathname === "/api/capabilities/catalog" && method === "GET") {
    const items = await orchestrator.listCapabilityCatalog();
    writeJson(res, 200, { items });
    return true;
  }

  if (pathname === "/api/capabilities/catalog" && method === "PUT") {
    const parsed = UpsertCapabilityGovernanceInputSchema.parse(await readJsonBody(req));
    if (
      !(await auth.requireAdminPinHttp(req, res, `Update governance for ${parsed.kind}:${parsed.key}`, {
        tier: "standard",
      }))
    ) {
      return true;
    }
    const record = orchestrator.upsertCapabilityGovernance(parsed);
    writeJson(res, 200, { record });
    return true;
  }

  const capDeleteMatch = pathname.match(/^\/api\/capabilities\/catalog\/(skill|mcp)\/([^/]+)$/);
  if (capDeleteMatch && method === "DELETE") {
    const kind = CapabilityKindSchema.parse(capDeleteMatch[1]);
    const key = decodeRouteParam(capDeleteMatch[2], "capabilityKey");
    if (
      !(await auth.requireAdminPinHttp(req, res, `Reset governance for ${kind}:${key}`, { tier: "standard" }))
    ) {
      return true;
    }
    const deleted = orchestrator.deleteCapabilityGovernance(kind, key);
    writeJson(res, deleted ? 200 : 404, { deleted });
    return true;
  }

  if (pathname === "/api/bridges" && method === "GET") {
    writeJson(res, 200, { bridges: orchestrator.listMessagingBridges() });
    return true;
  }

  if (pathname === "/api/bridges" && method === "POST") {
    const parsed = CreateMessagingBridgeInputSchema.parse(await readJsonBody(req));
    if (
      !(await auth.requireAdminPinHttp(req, res, `Create messaging bridge "${parsed.name}"`, {
        tier: "standard",
      }))
    ) {
      return true;
    }
    const bridge = orchestrator.createMessagingBridge(parsed);
    writeJson(res, 201, { bridge });
    return true;
  }

  const bridgeToggleMatch = pathname.match(/^\/api\/bridges\/([^/]+)\/toggle$/);
  if (bridgeToggleMatch && method === "PATCH") {
    const id = decodeRouteParam(bridgeToggleMatch[1], "bridgeId");
    const body = ToggleEnabledBodySchema.parse(await readJsonBody(req));
    if (
      !(await auth.requireAdminPinHttp(req, res, `Toggle messaging bridge "${id}"`, { tier: "standard" }))
    ) {
      return true;
    }
    const bridge = orchestrator.toggleMessagingBridge(id, body.enabled);
    writeJson(res, bridge ? 200 : 404, { bridge });
    return true;
  }

  const bridgeTestMatch = pathname.match(/^\/api\/bridges\/([^/]+)\/test$/);
  if (bridgeTestMatch && method === "POST") {
    const id = decodeRouteParam(bridgeTestMatch[1], "bridgeId");
    if (!(await auth.requireAdminPinHttp(req, res, `Test messaging bridge "${id}"`, { tier: "daily" }))) {
      return true;
    }
    const body = TestBridgeBodySchema.parse(await readJsonBody(req));
    const result = await orchestrator.testMessagingBridge(id, body.text);
    writeJson(res, result.ok ? 200 : 400, result);
    return true;
  }

  const bridgeDelMatch = pathname.match(/^\/api\/bridges\/([^/]+)$/);
  if (bridgeDelMatch && method === "DELETE") {
    const id = decodeRouteParam(bridgeDelMatch[1], "bridgeId");
    if (
      !(await auth.requireAdminPinHttp(req, res, `Delete messaging bridge "${id}"`, { tier: "standard" }))
    ) {
      return true;
    }
    const deleted = orchestrator.deleteMessagingBridge(id);
    writeJson(res, deleted ? 200 : 404, { deleted });
    return true;
  }

  const waConnectMatch = pathname.match(/^\/api\/bridges\/([^/]+)\/whatsapp\/connect$/);
  if (waConnectMatch && method === "POST") {
    const id = decodeRouteParam(waConnectMatch[1], "bridgeId");
    if (
      !(await auth.requireAdminPinHttp(req, res, `Connect WhatsApp bridge "${id}"`, { tier: "standard" }))
    ) {
      return true;
    }
    const result = await orchestrator.connectWhatsAppBridge(id);
    writeJson(res, 200, result);
    return true;
  }

  const waDisconnectMatch = pathname.match(/^\/api\/bridges\/([^/]+)\/whatsapp\/disconnect$/);
  if (waDisconnectMatch && method === "POST") {
    const id = decodeRouteParam(waDisconnectMatch[1], "bridgeId");
    if (
      !(await auth.requireAdminPinHttp(req, res, `Disconnect WhatsApp bridge "${id}"`, { tier: "standard" }))
    ) {
      return true;
    }
    await orchestrator.disconnectWhatsAppBridge(id);
    writeJson(res, 200, { ok: true });
    return true;
  }

  if (pathname === "/api/connectors/status" && method === "GET") {
    const [github, onePassword, bitwarden, protonPass, googleWorkspaceRaw, linkedInRaw] = await Promise.all([
      orchestrator.getGitHubConnectorStatus(),
      orchestrator.getOnePasswordStatus(),
      orchestrator.getBitwardenStatus(),
      orchestrator.getProtonPassStatus(),
      orchestrator.getGoogleWorkspaceStatus(),
      orchestrator.getLinkedInStatus(),
    ]);
    const publicBase = ctx.publicUrl?.trim().replace(/\/+$/, "");
    const vpsCallbackUri =
      publicBase && (ctx.mode === "vps" || publicBase.startsWith("https://"))
        ? `${publicBase}/api/connectors/oauth/callback`
        : null;
    const googleWorkspace = vpsCallbackUri
      ? { ...googleWorkspaceRaw, defaultRedirectUri: vpsCallbackUri }
      : googleWorkspaceRaw;
    const linkedIn = vpsCallbackUri ? { ...linkedInRaw, defaultRedirectUri: vpsCallbackUri } : linkedInRaw;
    const composio = orchestrator.getComposioStatus();
    writeJson(res, 200, {
      github,
      onePassword,
      bitwarden,
      protonPass,
      composio,
      googleWorkspace,
      linkedIn,
    });
    return true;
  }

  if (pathname === "/api/mac/automation" && method === "POST") {
    if (
      !(await auth.requireAdminPinHttp(req, res, "Request Mac automation permission", { tier: "sensitive" }))
    ) {
      return true;
    }
    const body = z.object({ targets: z.array(MacAutomationTargetSchema) }).parse(await readJsonBody(req));
    const results = await orchestrator.requestMacAutomation(body.targets);
    writeJson(res, 200, { results });
    return true;
  }

  if (pathname === "/api/connectors/github/connect" && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Connect GitHub connector", { tier: "standard" }))) {
      return true;
    }
    const body = z.object({ token: z.string().min(1) }).parse(await readJsonBody(req));
    writeJson(res, 200, await orchestrator.connectGitHubConnector(body.token));
    return true;
  }

  if (pathname === "/api/connectors/github/disconnect" && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Disconnect GitHub connector", { tier: "standard" }))) {
      return true;
    }
    writeJson(res, 200, await orchestrator.disconnectGitHubConnector());
    return true;
  }

  if (pathname === "/api/connectors/github/device-flow/start" && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Start GitHub browser sign-in", { tier: "standard" }))) {
      return true;
    }
    const flow = await orchestrator.startGitHubDeviceFlow();
    writeJson(res, 200, { flow });
    return true;
  }

  const githubDeviceFlowMatch = pathname.match(/^\/api\/connectors\/github\/device-flow\/([^/]+)$/);
  if (githubDeviceFlowMatch && method === "GET") {
    const flowId = decodeRouteParam(githubDeviceFlowMatch[1], "flowId");
    const flow = orchestrator.getGitHubDeviceFlow(flowId);
    writeJson(res, flow ? 200 : 404, { flow });
    return true;
  }

  const githubDeviceCancelMatch = pathname.match(/^\/api\/connectors\/github\/device-flow\/([^/]+)\/cancel$/);
  if (githubDeviceCancelMatch && method === "POST") {
    const flowId = decodeRouteParam(githubDeviceCancelMatch[1], "flowId");
    const flow = orchestrator.cancelGitHubDeviceFlow(flowId);
    writeJson(res, flow ? 200 : 404, { flow });
    return true;
  }

  if (pathname === "/api/connectors/github/repos" && method === "GET") {
    writeJson(res, 200, { repos: await orchestrator.listGitHubRepos() });
    return true;
  }

  if (pathname === "/api/connectors/github/issues" && method === "GET") {
    const repo = (url.searchParams.get("repo") ?? "").trim();
    if (!repo) {
      writeJson(res, 400, { error: "Missing repo query parameter" });
      return true;
    }
    writeJson(res, 200, { issues: await orchestrator.listGitHubIssues(repo) });
    return true;
  }

  if (pathname === "/api/connectors/onepassword/connect" && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Connect 1Password connector", { tier: "sensitive" }))) {
      return true;
    }
    const body = z.object({ token: z.string().min(1) }).parse(await readJsonBody(req));
    writeJson(res, 200, await orchestrator.connectOnePassword(body.token));
    return true;
  }

  if (pathname === "/api/connectors/onepassword/disconnect" && method === "POST") {
    if (
      !(await auth.requireAdminPinHttp(req, res, "Disconnect 1Password connector", { tier: "sensitive" }))
    ) {
      return true;
    }
    writeJson(res, 200, await orchestrator.disconnectOnePassword());
    return true;
  }

  if (pathname === "/api/connectors/onepassword/logins" && method === "GET") {
    if (!(await auth.requireAdminPinHttp(req, res, "List 1Password logins", { tier: "sensitive" }))) {
      return true;
    }
    writeJson(res, 200, { logins: await orchestrator.listOnePasswordLogins() });
    return true;
  }

  if (pathname === "/api/connectors/bitwarden/connect" && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Connect Bitwarden connector", { tier: "sensitive" }))) {
      return true;
    }
    const body = z
      .object({
        serverUrl: z.string().optional(),
        email: z.string().optional(),
        sessionKey: z.string().min(1),
      })
      .parse(await readJsonBody(req));
    writeJson(res, 200, await orchestrator.connectBitwarden(body));
    return true;
  }

  if (pathname === "/api/connectors/bitwarden/unlock" && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Unlock Bitwarden connector", { tier: "sensitive" }))) {
      return true;
    }
    const body = UnlockBitwardenInputSchema.parse(await readJsonBody(req));
    writeJson(res, 200, await orchestrator.unlockBitwarden(body));
    return true;
  }

  if (pathname === "/api/connectors/bitwarden/disconnect" && method === "POST") {
    if (
      !(await auth.requireAdminPinHttp(req, res, "Disconnect Bitwarden connector", { tier: "sensitive" }))
    ) {
      return true;
    }
    writeJson(res, 200, await orchestrator.disconnectBitwarden());
    return true;
  }

  if (pathname === "/api/connectors/bitwarden/logins" && method === "GET") {
    if (!(await auth.requireAdminPinHttp(req, res, "List Bitwarden logins", { tier: "sensitive" }))) {
      return true;
    }
    writeJson(res, 200, { logins: await orchestrator.listBitwardenLogins() });
    return true;
  }

  if (pathname === "/api/connectors/proton/logins" && method === "GET") {
    if (!(await auth.requireAdminPinHttp(req, res, "List Proton Pass logins", { tier: "sensitive" }))) {
      return true;
    }
    writeJson(res, 200, { logins: await orchestrator.listProtonPassLogins() });
    return true;
  }

  if (pathname === "/api/connectors/apple/query" && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Query Apple app connector", { tier: "daily" }))) {
      return true;
    }
    const body = z
      .object({
        app: z.enum(["Mail", "Calendar", "Contacts", "Reminders", "Notes", "Safari"]),
        action: z.enum(["list", "search", "summary"]).optional(),
        query: z.string().optional(),
        limit: z.number().int().min(1).max(25).optional(),
      })
      .parse(await readJsonBody(req));
    writeJson(res, 200, await orchestrator.queryAppleApp(body));
    return true;
  }

  if (pathname === "/api/connectors/composio/connect" && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Connect Composio connector", { tier: "standard" }))) {
      return true;
    }
    const body = z.object({ apiKey: z.string().min(1) }).parse(await readJsonBody(req));
    writeJson(res, 200, await orchestrator.connectComposio(body.apiKey));
    return true;
  }

  if (pathname === "/api/connectors/composio/disconnect" && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Disconnect Composio connector", { tier: "standard" }))) {
      return true;
    }
    writeJson(res, 200, orchestrator.disconnectComposio());
    return true;
  }

  if (pathname === "/api/connectors/composio/execute" && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Execute Composio action", { tier: "standard" }))) {
      return true;
    }
    const body = z
      .object({
        actionName: z.string().min(1),
        input: z.record(z.string(), z.unknown()).default({}),
      })
      .parse(await readJsonBody(req));
    writeJson(res, 200, await orchestrator.executeComposioAction(body.actionName, body.input));
    return true;
  }

  if (pathname === "/api/connectors/google/configure" && method === "POST") {
    if (
      !(await auth.requireAdminPinHttp(req, res, "Configure Google Workspace OAuth", { tier: "standard" }))
    ) {
      return true;
    }
    const body = GoogleWorkspaceConfigInputSchema.parse(await readJsonBody(req));
    writeJson(res, 200, await orchestrator.configureGoogleWorkspace(body));
    return true;
  }

  if (pathname === "/api/connectors/google/oauth/start" && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Start Google Workspace OAuth", { tier: "standard" }))) {
      return true;
    }
    const raw = await readJsonBody(req).catch(() => ({}));
    const body = StartConnectorOAuthInputSchema.parse(raw ?? {});
    const publicBase = ctx.publicUrl?.trim().replace(/\/+$/, "");
    const requestHost = typeof req.headers.host === "string" ? req.headers.host.trim() : "";
    const fallbackRedirectUri =
      !body.redirectUri && publicBase && (ctx.mode === "vps" || publicBase.startsWith("https://"))
        ? `${publicBase}/api/connectors/oauth/callback`
        : !body.redirectUri && requestHost
          ? `http://${requestHost}/api/connectors/oauth/callback`
          : undefined;
    writeJson(
      res,
      200,
      await orchestrator.startGoogleWorkspaceOAuth({
        ...body,
        ...(fallbackRedirectUri ? { fallbackRedirectUri } : {}),
      }),
    );
    return true;
  }

  if (pathname === "/api/connectors/google/disconnect" && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Disconnect Google Workspace", { tier: "standard" }))) {
      return true;
    }
    const raw = await readJsonBody(req).catch(() => ({}));
    const clear = Boolean((raw as { clearClientConfig?: boolean } | null)?.clearClientConfig);
    writeJson(res, 200, await orchestrator.disconnectGoogleWorkspace(clear));
    return true;
  }

  if (pathname === "/api/connectors/linkedin/configure" && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Configure LinkedIn OAuth", { tier: "standard" }))) {
      return true;
    }
    const body = LinkedInConfigInputSchema.parse(await readJsonBody(req));
    writeJson(res, 200, await orchestrator.configureLinkedIn(body));
    return true;
  }

  if (pathname === "/api/connectors/linkedin/oauth/start" && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Start LinkedIn OAuth", { tier: "standard" }))) {
      return true;
    }
    const raw = await readJsonBody(req).catch(() => ({}));
    const body = StartConnectorOAuthInputSchema.parse(raw ?? {});
    const publicBase = ctx.publicUrl?.trim().replace(/\/+$/, "");
    const requestHost = typeof req.headers.host === "string" ? req.headers.host.trim() : "";
    const fallbackRedirectUri =
      !body.redirectUri && publicBase && (ctx.mode === "vps" || publicBase.startsWith("https://"))
        ? `${publicBase}/api/connectors/oauth/callback`
        : !body.redirectUri && requestHost
          ? `http://${requestHost}/api/connectors/oauth/callback`
          : undefined;
    writeJson(
      res,
      200,
      await orchestrator.startLinkedInOAuth({
        ...body,
        ...(fallbackRedirectUri ? { fallbackRedirectUri } : {}),
      }),
    );
    return true;
  }

  if (pathname === "/api/connectors/linkedin/disconnect" && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Disconnect LinkedIn", { tier: "standard" }))) {
      return true;
    }
    const raw = await readJsonBody(req).catch(() => ({}));
    const clear = Boolean((raw as { clearClientConfig?: boolean } | null)?.clearClientConfig);
    writeJson(res, 200, await orchestrator.disconnectLinkedIn(clear));
    return true;
  }

  if (pathname === "/api/connectors/oauth/complete" && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Complete Connector OAuth", { tier: "standard" }))) {
      return true;
    }
    const body = CompleteConnectorOAuthInputSchema.parse(await readJsonBody(req));
    const completed = await orchestrator.completeConnectorOAuth(body.flowId, body.callbackUrlOrCode);
    writeJson(res, completed.status === "error" ? 400 : 200, completed);
    return true;
  }

  const connectorOAuthFlowMatch = pathname.match(/^\/api\/connectors\/oauth\/flows\/([^/]+)$/);
  if (connectorOAuthFlowMatch && method === "GET") {
    const flowId = decodeRouteParam(connectorOAuthFlowMatch[1], "flowId");
    const flow = orchestrator.getConnectorOAuthFlow(flowId);
    writeJson(res, flow ? 200 : 404, { flow });
    return true;
  }

  const connectorOAuthCancelMatch = pathname.match(/^\/api\/connectors\/oauth\/flows\/([^/]+)\/cancel$/);
  if (connectorOAuthCancelMatch && method === "POST") {
    const flowId = decodeRouteParam(connectorOAuthCancelMatch[1], "flowId");
    writeJson(res, 200, { cancelled: orchestrator.cancelConnectorOAuth(flowId) });
    return true;
  }

  if (pathname === "/api/mac-node/status" && method === "GET") {
    writeJson(res, 200, { status: orchestrator.getMacNodeStatus() });
    return true;
  }

  if (pathname === "/api/mac-node/kill-switch" && method === "POST") {
    let reason = "Kill-switch triggered via remote API";
    try {
      const rawBody = await readJsonBody(req);
      if (
        rawBody &&
        typeof rawBody === "object" &&
        typeof (rawBody as { reason?: unknown }).reason === "string" &&
        (rawBody as { reason: string }).reason.trim()
      ) {
        reason = (rawBody as { reason: string }).reason.trim();
      }
    } catch {
      // Optional body
    }
    const actorLabel = authContext.deviceId ? `Device ${authContext.deviceId}` : "Owner";
    orchestrator.db.appendAuditLog({
      actor: actorLabel,
      category: "security",
      action: "Mac Node Kill-Switch Requested",
      detail: `Triggered over HTTP from ${auth.getClientIp(req)}: ${reason}`,
    });
    const status = orchestrator.triggerMacNodeKillSwitch(reason);
    writeJson(res, 200, { status });
    return true;
  }

  if (pathname === "/api/mac-node/audit" && method === "DELETE") {
    if (!(await auth.requireAdminPinHttp(req, res, "Clear Mac Node audit log", { tier: "sensitive" }))) {
      return true;
    }
    orchestrator.macNodeHub.clearAudit();
    writeJson(res, 200, { status: orchestrator.getMacNodeStatus() });
    return true;
  }

  return false;
}
