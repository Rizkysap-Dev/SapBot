import {
  CreateChannelInputSchema,
  CreateEventTriggerInputSchema,
  CreateRoutineFlowLinkInputSchema,
  CreateRoutineInputSchema,
  CreateWebhookInputSchema,
  CreateWorkflowInputSchema,
  HeartbeatEventTypeSchema,
  PreviewRoutineImpactDraftInputSchema,
  ResolveWorkflowApprovalInputSchema,
  ResumeWorkflowRunInputSchema,
  SendChannelMessageInputSchema,
  SummarizeMeetingInputSchema,
  UpdateChannelInputSchema,
  UpdateEventTriggerInputSchema,
  UpdateRoutineInputSchema,
  UpdateWorkflowInputSchema,
} from "@sapbot/contracts";
import { z } from "zod";
import {
  decodeRouteParam,
  JsonRecordSchema,
  readJsonBody,
  readRawBody,
  validateAuthorizedAttachmentPaths,
  writeJson,
} from "../http-helpers.js";
import type { PreAuthRouteContext, RouteContext } from "./route-context.js";

const ReactMessageBodySchema = z.object({
  emoji: z.string().trim().min(1).max(32).optional(),
  actor: z.string().trim().min(1).max(120).optional(),
});
const RunWorkflowBodySchema = z.object({ input: z.string().optional() });
const UpdateRoutineBodySchema = UpdateRoutineInputSchema.omit({ id: true }).refine(
  (data) => Object.values(data).some((value) => value !== undefined),
  { message: "At least one routine field must be provided" },
);

/** Handle public HMAC/secret-authenticated `/webhooks/:slug` and `/webhooks/bridge/:id` requests. */
export async function handlePublicWebhookRoutes(ctx: PreAuthRouteContext): Promise<boolean> {
  const { req, res, url, pathname, method, orchestrator, auth } = ctx;

  // Public inbound messaging bridge webhook route (/webhooks/bridge/:id)
  const bridgeWebhookMatch = pathname.match(/^\/webhooks\/bridge\/([^/]+)$/);
  if (bridgeWebhookMatch && (method === "GET" || method === "POST")) {
    let bridgeId: string;
    try {
      bridgeId = decodeRouteParam(bridgeWebhookMatch[1], "bridge id");
    } catch {
      writeJson(res, 400, { ok: false, message: "Malformed bridge webhook id" });
      return true;
    }

    const rate = auth.checkWebhookRateLimit(req, `bridge:${bridgeId}`);
    if (!rate.ok) {
      res.setHeader("Retry-After", String(rate.retryAfterSeconds));
      writeJson(res, 429, {
        ok: false,
        message: `Webhook rate limit exceeded. Retry after ${rate.retryAfterSeconds}s.`,
      });
      return true;
    }

    let rawBody = "";
    if (method === "POST") {
      try {
        rawBody = await readRawBody(req);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Invalid request body";
        writeJson(res, msg === "Request body too large" ? 413 : 400, { ok: false, message: msg });
        return true;
      }
    }

    const result = await orchestrator.handlePublicBridgeWebhook(bridgeId, {
      method,
      query: url.searchParams,
      headers: req.headers,
      rawBody,
    });
    if (typeof result.rawText === "string") {
      res.writeHead(result.status, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(result.rawText);
      return true;
    }
    writeJson(res, result.status, result.body);
    return true;
  }

  // Public webhook trigger route (authenticates via Standard Webhooks HMAC, x-sapbot-signature, x-sapbot-secret, or ?secret=)
  const webhookHookMatch = pathname.match(/^\/webhooks\/([^/]+)$/);
  if (!webhookHookMatch || method !== "POST") {
    return false;
  }

  let slug: string;
  try {
    slug = decodeRouteParam(webhookHookMatch[1], "webhook slug");
  } catch {
    writeJson(res, 400, { ok: false, message: "Malformed webhook slug" });
    return true;
  }

  const rate = auth.checkWebhookRateLimit(req, slug);
  if (!rate.ok) {
    res.setHeader("Retry-After", String(rate.retryAfterSeconds));
    writeJson(res, 429, {
      ok: false,
      message: `Webhook rate limit exceeded. Retry after ${rate.retryAfterSeconds}s.`,
    });
    return true;
  }

  const secretHeader =
    (typeof req.headers["x-sapbot-secret"] === "string" ? req.headers["x-sapbot-secret"] : null) ??
    url.searchParams.get("secret");
  const webhookId = typeof req.headers["webhook-id"] === "string" ? req.headers["webhook-id"] : null;
  const webhookTimestamp =
    typeof req.headers["webhook-timestamp"] === "string" ? req.headers["webhook-timestamp"] : null;
  const webhookSignature =
    typeof req.headers["webhook-signature"] === "string" ? req.headers["webhook-signature"] : null;
  const hmacSignature =
    typeof req.headers["x-sapbot-signature"] === "string" ? req.headers["x-sapbot-signature"] : null;

  let rawBodyText: string;
  try {
    rawBodyText = await readRawBody(req);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Invalid request body";
    writeJson(res, msg === "Request body too large" ? 413 : 400, { ok: false, message: msg });
    return true;
  }

  const contentType = String(req.headers["content-type"] ?? "").toLowerCase();
  let payloadText = rawBodyText;
  if (rawBodyText.trim().length === 0) {
    payloadText = "{}";
  } else {
    try {
      const parsedJson: unknown = JSON.parse(rawBodyText);
      payloadText = typeof parsedJson === "string" ? parsedJson : JSON.stringify(parsedJson, null, 2);
    } catch {
      if (
        contentType.includes("application/json") ||
        contentType.includes("+json") ||
        (!webhookSignature && !hmacSignature && !secretHeader)
      ) {
        writeJson(res, 400, { ok: false, message: "Invalid JSON request body" });
        return true;
      }
    }
  }

  const result = await orchestrator.triggerWebhookBySlug(slug, secretHeader, payloadText, {
    rawBody: rawBodyText,
    webhookId,
    webhookTimestamp,
    webhookSignature,
    hmacSignature,
  });
  const status = result.ok
    ? 202
    : result.message === "Invalid webhook secret"
      ? 401
      : result.message === "Webhook not found or disabled"
        ? 404
        : 400;
  writeJson(res, status, result);
  return true;
}

/** Handle channels, workflows, routines, routine flows, webhooks, and outbound delivery routes. */
export async function handleChannelsWorkflowsRoutes(ctx: RouteContext): Promise<boolean> {
  const { req, res, url, pathname, method, orchestrator, auth } = ctx;

  if (pathname === "/api/channels" && method === "GET") {
    writeJson(res, 200, { channels: orchestrator.listChannels() });
    return true;
  }

  if (pathname === "/api/channels" && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Create channel", { tier: "daily" }))) {
      return true;
    }
    const parsed = CreateChannelInputSchema.parse(await readJsonBody(req));
    const channel = orchestrator.createChannel(parsed);
    writeJson(res, 201, { channel });
    return true;
  }

  const channelMsgsMatch = pathname.match(/^\/api\/channels\/([^/]+)\/messages$/);
  if (channelMsgsMatch) {
    const channelId = decodeRouteParam(channelMsgsMatch[1], "channelId");
    if (method === "GET") {
      writeJson(res, 200, {
        messages: orchestrator.listChannelMessages(
          channelId,
          z.coerce
            .number()
            .int()
            .min(1)
            .max(500)
            .parse(url.searchParams.get("limit") ?? 200),
          url.searchParams.get("before") ?? undefined,
        ),
      });
      return true;
    }
    if (method === "POST") {
      const body = JsonRecordSchema.parse(await readJsonBody(req));
      const parsed = SendChannelMessageInputSchema.parse({ ...body, channelId });
      const targetAgent = parsed.targetAgentId
        ? (orchestrator.listAgents().find((item) => item.id === parsed.targetAgentId) ?? null)
        : null;
      if (!validateAuthorizedAttachmentPaths(orchestrator, res, parsed.attachmentPaths, targetAgent)) {
        return true;
      }
      const message = await orchestrator.sendChannelMessage(
        { ...parsed, senderType: "user", senderId: "user", senderName: "You" },
        { ownerAuthenticated: true },
      );
      writeJson(res, 201, { message });
      return true;
    }
  }

  const channelItemMatch = pathname.match(/^\/api\/channels\/([^/]+)$/);
  if (channelItemMatch) {
    const channelId = decodeRouteParam(channelItemMatch[1], "channelId");
    if (method === "PATCH") {
      if (!(await auth.requireAdminPinHttp(req, res, `Update channel "${channelId}"`, { tier: "daily" }))) {
        return true;
      }
      const body = JsonRecordSchema.parse(await readJsonBody(req));
      const parsed = UpdateChannelInputSchema.parse({ ...body, id: channelId });
      const channel = orchestrator.updateChannel(parsed);
      writeJson(res, 200, { channel });
      return true;
    }
    if (method === "DELETE") {
      if (!(await auth.requireAdminPinHttp(req, res, `Delete channel "${channelId}"`, { tier: "daily" }))) {
        return true;
      }
      const deleted = orchestrator.deleteChannel(channelId);
      writeJson(res, deleted ? 200 : 404, { deleted });
      return true;
    }
  }

  const channelClearMatch = pathname.match(/^\/api\/channels\/([^/]+)\/clear$/);
  if (channelClearMatch && method === "POST") {
    const channelId = decodeRouteParam(channelClearMatch[1], "channelId");
    if (!(await auth.requireAdminPinHttp(req, res, `Clear channel "${channelId}"`, { tier: "daily" }))) {
      return true;
    }
    const cleared = orchestrator.clearChannelMessages(channelId);
    writeJson(res, cleared ? 200 : 404, { cleared });
    return true;
  }

  const channelCompactMatch = pathname.match(/^\/api\/channels\/([^/]+)\/compact$/);
  if (channelCompactMatch && method === "POST") {
    const channelId = decodeRouteParam(channelCompactMatch[1], "channelId");
    if (!(await auth.requireAdminPinHttp(req, res, `Compact channel "${channelId}"`, { tier: "daily" }))) {
      return true;
    }
    const channel = orchestrator.compactChannel(channelId);
    writeJson(res, 200, { channel });
    return true;
  }

  const channelStopMatch = pathname.match(/^\/api\/channels\/([^/]+)\/stop$/);
  if (channelStopMatch && method === "POST") {
    const channelId = decodeRouteParam(channelStopMatch[1], "channelId");
    const body = JsonRecordSchema.parse(await readJsonBody(req).catch(() => ({})));
    const processId =
      typeof body.processId === "string" && body.processId.trim() ? body.processId.trim() : undefined;
    const stopped = orchestrator.stopChannelDispatch(channelId, processId);
    writeJson(res, 200, { stopped });
    return true;
  }

  const channelMsgReactMatch = pathname.match(/^\/api\/channel-messages\/([^/]+)\/react$/);
  if (channelMsgReactMatch && method === "POST") {
    const msgId = decodeRouteParam(channelMsgReactMatch[1], "messageId");
    const body = ReactMessageBodySchema.parse(await readJsonBody(req));
    const message = orchestrator.toggleChannelMessageReaction(
      msgId,
      body.emoji || "👍",
      body.actor || "user",
    );
    writeJson(res, message ? 200 : 404, { message });
    return true;
  }

  const channelMsgPinMatch = pathname.match(/^\/api\/channel-messages\/([^/]+)\/pin$/);
  if (channelMsgPinMatch && method === "POST") {
    const msgId = decodeRouteParam(channelMsgPinMatch[1], "messageId");
    const message = orchestrator.toggleChannelMessagePin(msgId);
    writeJson(res, message ? 200 : 404, { message });
    return true;
  }

  const channelMsgRegenMatch = pathname.match(/^\/api\/channel-messages\/([^/]+)\/regenerate$/);
  if (channelMsgRegenMatch && method === "POST") {
    const msgId = decodeRouteParam(channelMsgRegenMatch[1], "messageId");
    const result = await orchestrator.regenerateChannelMessage(msgId, { ownerAuthenticated: true });
    writeJson(res, result ? 202 : 404, result ?? { error: "Channel message not found" });
    return true;
  }

  const channelMsgItemMatch = pathname.match(/^\/api\/channel-messages\/([^/]+)$/);
  if (channelMsgItemMatch) {
    const msgId = decodeRouteParam(channelMsgItemMatch[1], "messageId");
    if (method === "PATCH") {
      const body = z.object({ content: z.string().max(50_000) }).parse(await readJsonBody(req));
      const message = orchestrator.editChannelMessage(msgId, body.content);
      writeJson(res, message ? 200 : 404, { message });
      return true;
    }
    if (method === "DELETE") {
      const deleted = orchestrator.deleteChannelMessage(msgId);
      writeJson(res, deleted ? 200 : 404, { deleted });
      return true;
    }
  }

  const channelSearchMatch = pathname.match(/^\/api\/channels\/([^/]+)\/messages\/search$/);
  if (channelSearchMatch && method === "GET") {
    const channelId = decodeRouteParam(channelSearchMatch[1], "channelId");
    const q = (url.searchParams.get("q") ?? "").trim();
    const limit = z.coerce
      .number()
      .int()
      .min(1)
      .max(100)
      .parse(url.searchParams.get("limit") ?? 40);
    writeJson(res, 200, {
      hits: q ? orchestrator.searchChannelMessages(channelId, q, limit) : [],
    });
    return true;
  }

  const channelWindowMatch = pathname.match(/^\/api\/channels\/([^/]+)\/messages\/window$/);
  if (channelWindowMatch && method === "GET") {
    const channelId = decodeRouteParam(channelWindowMatch[1], "channelId");
    const around = (url.searchParams.get("around") ?? "").trim();
    if (!around) {
      writeJson(res, 400, { error: "Missing required 'around' message ID" });
      return true;
    }
    const before = z.coerce
      .number()
      .int()
      .min(0)
      .max(100)
      .parse(url.searchParams.get("before") ?? 15);
    const after = z.coerce
      .number()
      .int()
      .min(0)
      .max(100)
      .parse(url.searchParams.get("after") ?? 15);
    writeJson(res, 200, {
      messages: orchestrator.readChannelMessageWindow(channelId, around, before, after),
    });
    return true;
  }

  const channelPinnedMatch = pathname.match(/^\/api\/channels\/([^/]+)\/pinned$/);
  if (channelPinnedMatch && method === "GET") {
    const channelId = decodeRouteParam(channelPinnedMatch[1], "channelId");
    const limit = z.coerce
      .number()
      .int()
      .min(1)
      .max(200)
      .parse(url.searchParams.get("limit") ?? 50);
    writeJson(res, 200, {
      messages: orchestrator.listPinnedChannelMessages(channelId, limit),
    });
    return true;
  }

  const channelReadMatch = pathname.match(/^\/api\/channels\/([^/]+)\/read$/);
  if (channelReadMatch && method === "POST") {
    const channelId = decodeRouteParam(channelReadMatch[1], "channelId");
    const channel = orchestrator.markChannelRead(
      channelId,
      undefined,
      url.searchParams.get("through") ?? undefined,
    );
    writeJson(res, channel ? 200 : 404, { channel });
    return true;
  }

  const channelExportMatch = pathname.match(/^\/api\/channels\/([^/]+)\/export$/);
  if (channelExportMatch && method === "GET") {
    const channelId = decodeRouteParam(channelExportMatch[1], "channelId");
    try {
      const exported = orchestrator.exportChannelMarkdown(channelId);
      writeJson(res, 200, exported);
    } catch {
      writeJson(res, 404, { error: "Channel not found" });
    }
    return true;
  }

  if (pathname === "/api/workflows" && method === "GET") {
    writeJson(res, 200, {
      workflows: orchestrator.listWorkflows(),
      runs: orchestrator.listWorkflowRuns(),
    });
    return true;
  }

  if (pathname === "/api/workflows" && method === "POST") {
    const parsed = CreateWorkflowInputSchema.parse(await readJsonBody(req));
    if (!(await auth.requireAdminPinHttp(req, res, `Create workflow "${parsed.name}"`, { tier: "daily" }))) {
      return true;
    }
    const workflow = orchestrator.createWorkflow(parsed);
    writeJson(res, 201, { workflow });
    return true;
  }

  const wfRunMatch = pathname.match(/^\/api\/workflows\/([^/]+)\/run$/);
  if (wfRunMatch && method === "POST") {
    const workflowId = decodeRouteParam(wfRunMatch[1], "workflowId");
    const body = RunWorkflowBodySchema.parse(await readJsonBody(req));
    if (!(await auth.requireAdminPinHttp(req, res, `Run workflow "${workflowId}"`, { tier: "daily" }))) {
      return true;
    }
    const run = await orchestrator.runWorkflow(workflowId, body.input ?? "");
    writeJson(res, 202, { run });
    return true;
  }

  const wfResumeMatch = pathname.match(/^\/api\/workflow-runs\/([^/]+)\/resume$/);
  if (wfResumeMatch && method === "POST") {
    const runId = decodeRouteParam(wfResumeMatch[1], "runId");
    const rawBody = await readJsonBody(req);
    const parsed = ResumeWorkflowRunInputSchema.parse(rawBody && typeof rawBody === "object" ? rawBody : {});
    if (!(await auth.requireAdminPinHttp(req, res, `Resume workflow run "${runId}"`, { tier: "daily" }))) {
      return true;
    }
    if (!orchestrator.db.getWorkflowRun(runId)) {
      writeJson(res, 404, { error: `Workflow run "${runId}" not found` });
      return true;
    }
    try {
      const run = await orchestrator.resumeWorkflowRun(runId, parsed);
      writeJson(res, 202, { run });
    } catch (err) {
      writeJson(res, 409, {
        error: err instanceof Error ? err.message : "Failed to resume workflow run",
      });
    }
    return true;
  }

  const wfApproveMatch = pathname.match(/^\/api\/workflow-runs\/([^/]+)\/approve$/);
  if (wfApproveMatch && method === "POST") {
    const runId = decodeRouteParam(wfApproveMatch[1], "runId");
    const parsed = ResolveWorkflowApprovalInputSchema.parse(await readJsonBody(req));
    if (
      !(await auth.requireAdminPinHttp(req, res, `Resolve workflow approval "${runId}"`, { tier: "daily" }))
    ) {
      return true;
    }
    if (!orchestrator.db.getWorkflowRun(runId)) {
      writeJson(res, 404, { error: `Workflow run "${runId}" not found` });
      return true;
    }
    try {
      const run = await orchestrator.resolveWorkflowApproval(runId, parsed);
      writeJson(res, 202, { run });
    } catch (err) {
      writeJson(res, 409, {
        error: err instanceof Error ? err.message : "Failed to resolve workflow approval",
      });
    }
    return true;
  }

  // ---- Event-Driven Heartbeats & Anti-Stall Watchdog (Wave 16B) ----

  if (pathname === "/api/heartbeats/triggers" && method === "GET") {
    const rawType = url.searchParams.get("eventType");
    const eventType = rawType ? HeartbeatEventTypeSchema.parse(rawType) : undefined;
    writeJson(res, 200, { triggers: orchestrator.listEventTriggers(eventType) });
    return true;
  }

  if (pathname === "/api/heartbeats/triggers" && method === "POST") {
    const parsed = CreateEventTriggerInputSchema.parse(await readJsonBody(req));
    if (
      !(await auth.requireAdminPinHttp(req, res, `Create event trigger "${parsed.name}"`, { tier: "daily" }))
    ) {
      return true;
    }
    writeJson(res, 201, { trigger: orchestrator.createEventTrigger(parsed) });
    return true;
  }

  const triggerMatch = pathname.match(/^\/api\/heartbeats\/triggers\/([^/]+)$/);
  if (triggerMatch && method === "PATCH") {
    const id = decodeRouteParam(triggerMatch[1], "triggerId");
    const body = JsonRecordSchema.parse(await readJsonBody(req));
    const parsed = UpdateEventTriggerInputSchema.parse({ ...body, id });
    if (!(await auth.requireAdminPinHttp(req, res, `Update event trigger "${id}"`, { tier: "daily" }))) {
      return true;
    }
    const trigger = orchestrator.updateEventTrigger(parsed);
    writeJson(res, trigger ? 200 : 404, { trigger });
    return true;
  }

  if (triggerMatch && method === "DELETE") {
    const id = decodeRouteParam(triggerMatch[1], "triggerId");
    if (!(await auth.requireAdminPinHttp(req, res, `Delete event trigger "${id}"`, { tier: "daily" }))) {
      return true;
    }
    const deleted = orchestrator.deleteEventTrigger(id);
    writeJson(res, deleted ? 200 : 404, { deleted });
    return true;
  }

  if (pathname === "/api/heartbeats/events" && method === "GET") {
    const limitRaw = Number(url.searchParams.get("limit") ?? 100);
    const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(500, Math.round(limitRaw))) : 100;
    const rawType = url.searchParams.get("eventType");
    const eventType = rawType ? HeartbeatEventTypeSchema.parse(rawType) : undefined;
    writeJson(res, 200, { events: orchestrator.listHeartbeatEvents(limit, eventType) });
    return true;
  }

  if (pathname === "/api/watchdog/alerts" && method === "GET") {
    const includeResolved = url.searchParams.get("includeResolved") === "true";
    const limitRaw = Number(url.searchParams.get("limit") ?? 100);
    const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(500, Math.round(limitRaw))) : 100;
    writeJson(res, 200, { alerts: orchestrator.listWatchdogAlerts({ includeResolved, limit }) });
    return true;
  }

  if (pathname === "/api/watchdog/sweep" && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Run anti-stall watchdog sweep", { tier: "daily" }))) {
      return true;
    }
    const result = await orchestrator.runWatchdogSweep();
    writeJson(res, 200, { result });
    return true;
  }

  const wfPatchMatch = pathname.match(/^\/api\/workflows\/([^/]+)$/);
  if (wfPatchMatch && method === "PATCH") {
    const id = decodeRouteParam(wfPatchMatch[1], "workflowId");
    const body = JsonRecordSchema.parse(await readJsonBody(req));
    const parsed = UpdateWorkflowInputSchema.parse({ ...body, id });
    if (!(await auth.requireAdminPinHttp(req, res, `Update workflow "${id}"`, { tier: "daily" }))) {
      return true;
    }
    const workflow = orchestrator.updateWorkflow(parsed);
    writeJson(res, workflow ? 200 : 404, { workflow });
    return true;
  }

  if (wfPatchMatch && method === "DELETE") {
    const id = decodeRouteParam(wfPatchMatch[1], "workflowId");
    if (!(await auth.requireAdminPinHttp(req, res, `Delete workflow "${id}"`, { tier: "daily" }))) {
      return true;
    }
    const deleted = orchestrator.deleteWorkflow(id);
    writeJson(res, deleted ? 200 : 404, { deleted });
    return true;
  }

  if (pathname === "/api/routines/calendar.ics" && method === "GET") {
    const agentId = url.searchParams.get("agentId") ?? undefined;
    const ics = orchestrator.exportRoutinesIcsCalendar(agentId);
    res.writeHead(200, {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'attachment; filename="sapbot-routines.ics"',
      "Cache-Control": "no-store",
    });
    res.end(ics);
    return true;
  }

  if (pathname === "/api/routines" && method === "GET") {
    writeJson(res, 200, { routines: orchestrator.listAllRoutines() });
    return true;
  }

  if (pathname === "/api/routines" && method === "POST") {
    const parsed = CreateRoutineInputSchema.parse(await readJsonBody(req));
    if (!(await auth.requireAdminPinHttp(req, res, `Create routine "${parsed.name}"`, { tier: "daily" }))) {
      return true;
    }
    const routine = orchestrator.createRoutine(parsed);
    writeJson(res, 201, { routine });
    return true;
  }

  const routineItemMatch = pathname.match(/^\/api\/routines\/([^/]+)$/);
  if (routineItemMatch) {
    const routineId = decodeRouteParam(routineItemMatch[1], "routineId");
    if (method === "PATCH") {
      const rawBody = JsonRecordSchema.parse(await readJsonBody(req));
      const parsed = UpdateRoutineBodySchema.parse(rawBody);
      const isToggleOnly =
        parsed.enabled !== undefined &&
        parsed.agentId === undefined &&
        parsed.targetChannelId === undefined &&
        parsed.name === undefined &&
        parsed.prompt === undefined &&
        parsed.intervalMinutes === undefined &&
        parsed.cronExpression === undefined &&
        parsed.catchUpMissed === undefined;
      if (
        !(await auth.requireAdminPinHttp(
          req,
          res,
          isToggleOnly ? `Toggle routine "${routineId}"` : `Update routine "${routineId}"`,
          { tier: "daily" },
        ))
      ) {
        return true;
      }
      if (isToggleOnly) {
        const routine = orchestrator.toggleRoutine(routineId, parsed.enabled as boolean);
        writeJson(res, routine ? 200 : 404, { routine });
        return true;
      }
      if (!orchestrator.db.getRoutine(routineId)) {
        writeJson(res, 404, { error: "Routine not found", routine: null });
        return true;
      }
      const routine = orchestrator.updateRoutine({ ...parsed, id: routineId });
      writeJson(res, 200, { routine });
      return true;
    }
    if (method === "DELETE") {
      if (!(await auth.requireAdminPinHttp(req, res, `Delete routine "${routineId}"`, { tier: "daily" }))) {
        return true;
      }
      const deleted = orchestrator.deleteRoutine(routineId);
      writeJson(res, deleted ? 200 : 404, { deleted });
      return true;
    }
  }

  const routineRunMatch = pathname.match(/^\/api\/routines\/([^/]+)\/run$/);
  if (routineRunMatch && method === "POST") {
    const routineId = decodeRouteParam(routineRunMatch[1], "routineId");
    if (!(await auth.requireAdminPinHttp(req, res, `Run routine "${routineId}"`, { tier: "daily" }))) {
      return true;
    }
    const routine = await orchestrator.runRoutineNow(routineId);
    writeJson(res, routine ? 200 : 404, { routine });
    return true;
  }

  if (pathname === "/api/routines/preview-impact" && method === "POST") {
    const parsed = PreviewRoutineImpactDraftInputSchema.parse(await readJsonBody(req));
    const preview = orchestrator.previewRoutineImpactDraft(parsed);
    writeJson(res, 200, { preview });
    return true;
  }

  const routineImpactMatch = pathname.match(/^\/api\/routines\/([^/]+)\/impact$/);
  if (routineImpactMatch && method === "GET") {
    const routineId = decodeRouteParam(routineImpactMatch[1], "routineId");
    const preview = orchestrator.previewRoutineImpact(routineId);
    writeJson(res, preview ? 200 : 404, { preview });
    return true;
  }

  if (pathname === "/api/automation/health" && method === "GET") {
    writeJson(res, 200, { health: orchestrator.getAutomationHealthSummary() });
    return true;
  }

  if (pathname === "/api/routine-flows" && method === "GET") {
    const routineId = url.searchParams.get("routineId") ?? undefined;
    writeJson(res, 200, { links: orchestrator.listRoutineFlowLinks(routineId) });
    return true;
  }

  if (pathname === "/api/routine-flows" && method === "POST") {
    const parsed = CreateRoutineFlowLinkInputSchema.parse(await readJsonBody(req));
    if (!(await auth.requireAdminPinHttp(req, res, "Create routine flow link", { tier: "daily" }))) {
      return true;
    }
    const link = orchestrator.createRoutineFlowLink(parsed);
    writeJson(res, 201, { link });
    return true;
  }

  const rfDelMatch = pathname.match(/^\/api\/routine-flows\/([^/]+)$/);
  if (rfDelMatch && method === "DELETE") {
    const id = decodeRouteParam(rfDelMatch[1], "routineFlowId");
    if (!(await auth.requireAdminPinHttp(req, res, `Delete routine flow link "${id}"`, { tier: "daily" }))) {
      return true;
    }
    writeJson(res, 200, { deleted: orchestrator.deleteRoutineFlowLink(id) });
    return true;
  }

  if (pathname === "/api/webhooks" && method === "GET") {
    writeJson(res, 200, { webhooks: orchestrator.listWebhooks() });
    return true;
  }

  if (pathname === "/api/webhooks" && method === "POST") {
    const parsed = CreateWebhookInputSchema.parse(await readJsonBody(req));
    if (
      !(await auth.requireAdminPinHttp(req, res, `Create webhook "${parsed.name}"`, { tier: "standard" }))
    ) {
      return true;
    }
    const webhook = orchestrator.createWebhook(parsed);
    writeJson(res, 201, { webhook });
    return true;
  }

  const webhookDelMatch = pathname.match(/^\/api\/webhooks\/([^/]+)$/);
  if (webhookDelMatch && method === "DELETE") {
    const id = decodeRouteParam(webhookDelMatch[1], "webhookId");
    if (!(await auth.requireAdminPinHttp(req, res, `Delete webhook "${id}"`, { tier: "standard" }))) {
      return true;
    }
    const deleted = orchestrator.deleteWebhook(id);
    writeJson(res, deleted ? 200 : 404, { deleted });
    return true;
  }

  if (pathname === "/api/outbound/recent" && method === "GET") {
    const limitRaw = Number(url.searchParams.get("limit") ?? 30);
    const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(100, Math.floor(limitRaw)) : 30;
    writeJson(res, 200, { deliveries: orchestrator.listRecentOutboundDeliveries(limit) });
    return true;
  }

  if (pathname === "/api/meetings" && method === "GET") {
    const agentId = url.searchParams.get("agentId")?.trim() || undefined;
    const limitRaw = Number(url.searchParams.get("limit") ?? 50);
    const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(200, Math.floor(limitRaw)) : 50;
    writeJson(res, 200, { notes: orchestrator.meetingNotes.listNotes(agentId, limit) });
    return true;
  }

  if (pathname === "/api/meetings/summarize" && method === "POST") {
    const parsed = SummarizeMeetingInputSchema.parse(await readJsonBody(req, 35 * 1024 * 1024));
    const note = await orchestrator.meetingNotes.summarizeRecording(parsed);
    writeJson(res, 201, { note });
    return true;
  }

  const meetingDelMatch = pathname.match(/^\/api\/meetings\/([^/]+)$/);
  if (meetingDelMatch && method === "DELETE") {
    const id = decodeRouteParam(meetingDelMatch[1], "meetingId");
    const deleted = orchestrator.meetingNotes.deleteNote(id);
    writeJson(res, deleted ? 200 : 404, { deleted });
    return true;
  }

  return false;
}
