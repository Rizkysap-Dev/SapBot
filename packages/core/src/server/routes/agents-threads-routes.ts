import { createReadStream, statSync } from "node:fs";
import path from "node:path";
import {
  ApplyRecordedSkillRepairInputSchema,
  ConfirmSkillMergeInputSchema,
  CreateAgentInputSchema,
  CreateAgentWaitInputSchema,
  CreateExternalAgentInputSchema,
  CreateMemoryInputSchema,
  CreatePromptTemplateInputSchema,
  InstallMarketplaceSkillInputSchema,
  isAutonomousPermissionMode,
  LaunchSwarmInputSchema,
  MemoryCorrectionApplyInputSchema,
  MemoryCorrectionPreviewInputSchema,
  MemoryGraphQuerySchema,
  MemoryScopeSchema,
  NotificationCategorySchema,
  PromptModelComparisonInputSchema,
  RegisterPushTokenInputSchema,
  ResolveGovernanceDraftInputSchema,
  ResolveInteractionInputSchema,
  ResolveKnowledgeConflictInputSchema,
  RevokeMemoryShareInputSchema,
  RollbackSkillRevisionInputSchema,
  RunRecordedBrowserSkillInputSchema,
  SaveRecordedBrowserSkillInputSchema,
  SaveSkillStudioInputSchema,
  SendAgentMailInputSchema,
  SendMessageInputSchema,
  SetSharedKvInputSchema,
  ShareMemoryInputSchema,
  TaskLeaseStatusSchema,
  TestSkillStudioInputSchema,
  UpdateAgentInputSchema,
  UpdateKnowledgeSyncConfigInputSchema,
  UpdateNotificationPreferencesInputSchema,
  UpdatePromptTemplateInputSchema,
} from "@sapbot/contracts";
import { z } from "zod";
import { MessageOperationConflict } from "../../storage/database.js";
import { isWithinDir } from "../../tools/tool-security.js";
import {
  decodeRouteParam,
  guessBridgeMediaMime,
  isAudioOrVideoMediaPath,
  JsonRecordSchema,
  MAX_STANDARD_MEDIA_BYTES,
  MAX_STREAM_MEDIA_BYTES,
  parseHttpByteRange,
  readJsonBody,
  resolveSafeBridgeMediaPath,
  stringArraysEqual,
  validateAuthorizedAttachmentPaths,
  writeJson,
} from "../http-helpers.js";
import type { RouteContext } from "./route-context.js";

const CreateThreadBodySchema = z.object({ title: z.string().trim().min(1).max(200).optional() });
const RenameThreadBodySchema = z.object({ title: z.string().trim().min(1).max(200) });
const SideQuestionBodySchema = z.object({
  question: z.string().trim().min(1),
  threadId: z.string().min(1).optional(),
});
const BranchThreadBodySchema = z.object({
  upToMessageId: z.string().min(1).optional(),
  title: z.string().trim().min(1).max(200).optional(),
});
const ReactMessageBodySchema = z.object({
  emoji: z.string().trim().min(1).max(32).optional(),
  actor: z.string().trim().min(1).max(120).optional(),
});
const WaitCloseStatusSchema = z.enum(["closed", "cancelled"]);
const WaitCloseBodySchema = z.object({ status: WaitCloseStatusSchema.optional() });
const UpdateQueuePromptBodySchema = z.object({ prompt: z.string().trim().min(1).max(100_000) });
const StageAttachmentBodySchema = z.object({
  fileName: z.string().trim().min(1).max(200),
  content: z.string().min(1).max(12_000_000),
  isText: z.boolean().default(false),
});
const AgentDataQueryBodySchema = z.object({
  sql: z.string().trim().min(1),
  params: z.array(z.union([z.string(), z.number(), z.boolean(), z.null()])).optional(),
});
const ThreadHiddenBodySchema = z.object({ hidden: z.boolean() });
const ThreadPinBodySchema = z.object({ pinned: z.boolean() });

/** Handle agents, threads, messages, queues, media, memories, skills, interactions, prompts, waits, mailbox, and agent-data routes. */
export async function handleAgentsThreadsRoutes(ctx: RouteContext): Promise<boolean> {
  const { req, res, url, pathname, method, orchestrator, auth } = ctx;

  if (method === "GET" && pathname === "/api/agents") {
    writeJson(res, 200, { agents: orchestrator.listAgents() });
    return true;
  }

  if (method === "POST" && pathname === "/api/agents") {
    const parsed = CreateAgentInputSchema.parse(await readJsonBody(req));
    const serverCfg = orchestrator.getServerSettings();
    const providerId = parsed.providerId;
    const isPrivilegedProvider =
      typeof providerId === "string" &&
      (providerId === "custom-acp" ||
        providerId.startsWith("custom:") ||
        providerId.startsWith("acp:") ||
        serverCfg.customAcpAgents.some((item) => item.id === providerId) ||
        serverCfg.customProviders.some((item) => item.id === providerId));
    const needsAdminPin =
      isAutonomousPermissionMode(parsed.permissionMode) ||
      Boolean(parsed.customCommand?.trim()) ||
      Boolean(parsed.workspacePath?.trim()) ||
      Boolean(parsed.mandatePolicy?.trim()) ||
      parsed.systemPromptLocked === true ||
      parsed.runtimePolicy !== undefined ||
      isPrivilegedProvider;
    if (
      needsAdminPin &&
      !(await auth.requireAdminPinHttp(
        req,
        res,
        `Create privileged agent "${parsed.name}" (${parsed.permissionMode})`,
        { tier: "critical" },
      ))
    ) {
      return true;
    }
    const agent = orchestrator.createAgent(parsed);
    writeJson(res, 201, { agent });
    return true;
  }

  const agentMatch = pathname.match(/^\/api\/agents\/([^/]+)$/);
  if (agentMatch) {
    const agentId = decodeRouteParam(agentMatch[1], "agentId");
    if (method === "PATCH") {
      const body = JsonRecordSchema.parse(await readJsonBody(req));
      const parsed = UpdateAgentInputSchema.parse({ ...body, id: agentId });
      const existing = orchestrator.listAgents().find((item) => item.id === agentId);
      if (!existing) {
        writeJson(res, 404, { error: "Agent not found" });
        return true;
      }
      const elevatesToAutonomous =
        parsed.permissionMode !== undefined &&
        parsed.permissionMode !== existing.permissionMode &&
        (parsed.permissionMode === "turbo" ||
          (isAutonomousPermissionMode(parsed.permissionMode) &&
            !isAutonomousPermissionMode(existing.permissionMode)));
      const enablesComputerUse = parsed.computerUse === true && !existing.computerUse;
      const changesAllowedFolders =
        parsed.allowedFolders !== undefined &&
        !stringArraysEqual(parsed.allowedFolders, existing.allowedFolders);
      const changesExcludedFolders =
        parsed.excludedFolders !== undefined &&
        !stringArraysEqual(parsed.excludedFolders, existing.excludedFolders);
      const changesCustomCommand =
        parsed.customCommand !== undefined &&
        (parsed.customCommand ?? null) !== (existing.customCommand ?? null);
      const changesFullAccessSystemPrompt =
        (isAutonomousPermissionMode(existing.permissionMode) ||
          isAutonomousPermissionMode(parsed.permissionMode)) &&
        parsed.systemPrompt !== undefined &&
        parsed.systemPrompt !== existing.systemPrompt;
      const changesMandateOrLock =
        (parsed.mandatePolicy !== undefined && parsed.mandatePolicy !== existing.mandatePolicy) ||
        (parsed.systemPromptLocked !== undefined &&
          parsed.systemPromptLocked !== existing.systemPromptLocked) ||
        parsed.runtimePolicy !== undefined ||
        ((existing.systemPromptLocked || parsed.systemPromptLocked) &&
          parsed.systemPrompt !== undefined &&
          parsed.systemPrompt !== existing.systemPrompt);
      const weakensExecutionSandbox =
        existing.executionSandbox === "docker" && parsed.executionSandbox === "host";
      const changesBrowserProfile =
        parsed.browserProfile !== undefined && parsed.browserProfile !== existing.browserProfile;
      const enablesAutomation = parsed.allowAutomation === true && !existing.allowAutomation;
      const relaxesRateLimit =
        parsed.maxTurnsPerHour !== undefined &&
        parsed.maxTurnsPerHour !== existing.maxTurnsPerHour &&
        (parsed.maxTurnsPerHour === 0 ||
          (existing.maxTurnsPerHour > 0 && parsed.maxTurnsPerHour > existing.maxTurnsPerHour));
      const existingDailyBudget = existing.dailyBudgetUsd ?? 0;
      const relaxesBudgetCap =
        (parsed.monthlyBudgetUsd !== undefined &&
          parsed.monthlyBudgetUsd !== existing.monthlyBudgetUsd &&
          (parsed.monthlyBudgetUsd === 0 ||
            (existing.monthlyBudgetUsd > 0 && parsed.monthlyBudgetUsd > existing.monthlyBudgetUsd))) ||
        (parsed.dailyBudgetUsd !== undefined &&
          parsed.dailyBudgetUsd !== existingDailyBudget &&
          (parsed.dailyBudgetUsd === 0 ||
            (existingDailyBudget > 0 && parsed.dailyBudgetUsd > existingDailyBudget))) ||
        (parsed.budgetHardStopEnabled === false && existing.budgetHardStopEnabled);
      const serverCfg = orchestrator.getServerSettings();
      const switchesToPrivilegedProvider =
        parsed.providerId !== undefined &&
        parsed.providerId !== existing.providerId &&
        (parsed.providerId === "custom-acp" ||
          parsed.providerId.startsWith("custom:") ||
          parsed.providerId.startsWith("acp:") ||
          serverCfg.customAcpAgents.some((item) => item.id === parsed.providerId) ||
          serverCfg.customProviders.some((item) => item.id === parsed.providerId));

      if (
        (elevatesToAutonomous ||
          enablesComputerUse ||
          changesAllowedFolders ||
          changesExcludedFolders ||
          changesCustomCommand ||
          changesFullAccessSystemPrompt ||
          changesMandateOrLock ||
          weakensExecutionSandbox ||
          changesBrowserProfile ||
          enablesAutomation ||
          relaxesRateLimit ||
          relaxesBudgetCap ||
          switchesToPrivilegedProvider) &&
        !(await auth.requireAdminPinHttp(req, res, `Update privileged settings on agent "${existing.name}"`, {
          tier: "critical",
        }))
      ) {
        return true;
      }

      const agent = orchestrator.updateAgent(parsed);
      if (changesMandateOrLock) {
        orchestrator.db.appendAuditLog({
          actor: ctx.authContext.deviceId ? `Device ${ctx.authContext.deviceId}` : "Owner",
          category: "permission",
          action: "Update Agent Mandate Policy",
          detail: `Updated mandate/lock policy on agent "${agent.name}" (systemPromptLocked=${agent.systemPromptLocked})`,
        });
      }
      writeJson(res, 200, { agent });
      return true;
    }
    if (method === "DELETE") {
      if (!(await auth.requireAdminPinHttp(req, res, `Delete agent "${agentId}"`, { tier: "critical" }))) {
        return true;
      }
      const deleted = orchestrator.deleteAgent(agentId);
      writeJson(res, deleted ? 200 : 404, { deleted });
      return true;
    }
  }

  const agentPermissionsMatch = pathname.match(/^\/api\/agents\/([^/]+)\/permissions$/);
  if (agentPermissionsMatch && method === "POST") {
    const agentId = decodeRouteParam(agentPermissionsMatch[1], "agentId");
    const body = z.object({ toolName: z.string().trim().min(1).max(200) }).parse(await readJsonBody(req));
    if (
      !(await auth.requireAdminPinHttp(req, res, `Grant Always Allow "${body.toolName}" to agent`, {
        tier: "sensitive",
      }))
    ) {
      return true;
    }
    const granted = orchestrator.grantAgentToolPermission(agentId, body.toolName);
    writeJson(res, granted ? 200 : 404, { granted });
    return true;
  }

  const threadsMatch = pathname.match(/^\/api\/agents\/([^/]+)\/threads$/);
  if (threadsMatch) {
    const agentId = decodeRouteParam(threadsMatch[1], "agentId");
    if (method === "GET") {
      writeJson(res, 200, { threads: orchestrator.listThreads(agentId) });
      return true;
    }
    if (method === "POST") {
      const body = CreateThreadBodySchema.parse(await readJsonBody(req));
      const thread = orchestrator.createThread(agentId, body.title);
      writeJson(res, 201, { thread });
      return true;
    }
  }

  const threadMsgsMatch = pathname.match(/^\/api\/threads\/([^/]+)\/messages$/);
  if (threadMsgsMatch && method === "GET") {
    const threadId = decodeRouteParam(threadMsgsMatch[1], "threadId");
    writeJson(res, 200, { messages: orchestrator.listMessages(threadId) });
    return true;
  }

  const threadItemMatch = pathname.match(/^\/api\/threads\/([^/]+)$/);
  if (threadItemMatch) {
    const threadId = decodeRouteParam(threadItemMatch[1], "threadId");
    if (method === "PATCH") {
      const body = RenameThreadBodySchema.parse(await readJsonBody(req));
      const thread = orchestrator.renameThread(threadId, body.title);
      writeJson(res, 200, { thread });
      return true;
    }
    if (method === "DELETE") {
      if (!(await auth.requireAdminPinHttp(req, res, `Delete thread "${threadId}"`, { tier: "daily" }))) {
        return true;
      }
      const deleted = orchestrator.deleteThread(threadId);
      writeJson(res, deleted ? 200 : 404, { deleted });
      return true;
    }
  }

  if (pathname === "/api/messages/search" && method === "GET") {
    const q = (url.searchParams.get("q") ?? "").trim();
    const threadId = url.searchParams.get("threadId")?.trim() || undefined;
    const agentIdParam = url.searchParams.get("agentId")?.trim() || undefined;
    const limitRaw = Number(url.searchParams.get("limit") ?? 20);
    const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(100, Math.floor(limitRaw)) : 20;
    if (!q) {
      writeJson(res, 200, { hits: [] });
      return true;
    }
    if (agentIdParam) {
      const hits = orchestrator.db.searchMessagesFts(agentIdParam, q, { threadId, limit });
      writeJson(res, 200, { hits });
      return true;
    }
    const hits = orchestrator
      .listAgents()
      .flatMap((agent) =>
        orchestrator.db
          .searchMessagesFts(agent.id, q, { threadId, limit })
          .map((hit) => ({ ...hit, agentId: agent.id })),
      )
      .sort((a, b) => b.score - a.score || b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit);
    writeJson(res, 200, { hits });
    return true;
  }

  const msgAttMatch = pathname.match(/^\/api\/messages\/([^/]+)\/attachments\/([^/]+)$/);
  if (msgAttMatch && method === "DELETE") {
    const messageId = decodeRouteParam(msgAttMatch[1], "messageId");
    const attachmentId = decodeRouteParam(msgAttMatch[2], "attachmentId");
    const outcome = orchestrator.removeMessageAttachment(messageId, attachmentId);
    writeJson(res, outcome.updated || outcome.deleted ? 200 : 404, outcome);
    return true;
  }

  const msgItemMatch = pathname.match(/^\/api\/messages\/([^/]+)$/);
  if (msgItemMatch && method === "DELETE") {
    const messageId = decodeRouteParam(msgItemMatch[1], "messageId");
    if (!(await auth.requireAdminPinHttp(req, res, `Delete message "${messageId}"`, { tier: "daily" }))) {
      return true;
    }
    const deleted = orchestrator.deleteMessage(messageId);
    writeJson(res, deleted ? 200 : 404, { deleted });
    return true;
  }

  const sideQuestionMatch = pathname.match(/^\/api\/agents\/([^/]+)\/side-question$/);
  if (sideQuestionMatch && method === "POST") {
    const agentId = decodeRouteParam(sideQuestionMatch[1], "agentId");
    const body = SideQuestionBodySchema.parse(await readJsonBody(req));
    const answer = await orchestrator.askSideQuestion(agentId, body.question, body.threadId);
    writeJson(res, 200, { answer });
    return true;
  }

  const queueMatch = pathname.match(/^\/api\/agents\/([^/]+)\/queue$/);
  if (queueMatch && method === "GET") {
    const agentId = decodeRouteParam(queueMatch[1], "agentId");
    writeJson(res, 200, { items: orchestrator.listQueue(agentId) });
    return true;
  }

  const queueItemMatch = pathname.match(/^\/api\/queue\/([^/]+)$/);
  if (queueItemMatch) {
    const itemId = decodeRouteParam(queueItemMatch[1], "itemId");
    if (method === "DELETE") {
      const result = orchestrator.cancelQueueItem(itemId);
      writeJson(res, result ? 200 : 404, { cancelled: Boolean(result) });
      return true;
    }
    if (method === "PATCH") {
      const body = UpdateQueuePromptBodySchema.parse(await readJsonBody(req));
      const item = orchestrator.updateQueueItem(itemId, body.prompt);
      writeJson(res, item ? 200 : 404, { item });
      return true;
    }
  }

  const steerQueueMatch = pathname.match(/^\/api\/queue\/([^/]+)\/steer$/);
  if (steerQueueMatch && method === "POST") {
    const itemId = decodeRouteParam(steerQueueMatch[1], "itemId");
    const steered = await orchestrator.steerQueueItemNow(itemId);
    writeJson(res, steered ? 200 : 404, { steered });
    return true;
  }

  const queueReorderMatch = pathname.match(/^\/api\/queue\/([^/]+)\/reorder$/);
  if (queueReorderMatch && method === "POST") {
    const itemId = decodeRouteParam(queueReorderMatch[1], "itemId");
    const body = z.object({ direction: z.enum(["up", "down"]) }).parse(await readJsonBody(req));
    const reordered = orchestrator.reorderQueueItem(itemId, body.direction);
    writeJson(res, reordered ? 200 : 404, { reordered });
    return true;
  }

  if (pathname === "/api/attachments/stage" && method === "POST") {
    const body = StageAttachmentBodySchema.parse(await readJsonBody(req, 12 * 1024 * 1024));
    const attachment = await orchestrator.stageTempAttachment(body.fileName, body.content, body.isText);
    writeJson(res, 201, { attachment });
    return true;
  }

  if (pathname === "/api/media" && (method === "GET" || method === "HEAD")) {
    const rawPath = url.searchParams.get("path") ?? "";
    const isDownload = url.searchParams.get("download") === "1";
    const safePath = resolveSafeBridgeMediaPath(
      rawPath,
      [orchestrator.workspaceManager.baseRoot, orchestrator.workspaceManager.sharedRoot],
      orchestrator.workspaceManager.sharedRoot,
      ctx.mode === "local",
      { allowDownloads: isDownload },
    );
    if (!safePath) {
      writeJson(res, 404, { error: "Media file not found or forbidden" });
      return true;
    }
    const stat = statSync(safePath);
    const maxBytes = isAudioOrVideoMediaPath(safePath) ? MAX_STREAM_MEDIA_BYTES : MAX_STANDARD_MEDIA_BYTES;
    if (!stat.isFile() || stat.size > maxBytes) {
      writeJson(res, 413, { error: "Media file invalid or exceeds size limit" });
      return true;
    }
    const rawRangeHeader = Array.isArray(req.headers.range) ? req.headers.range[0] : req.headers.range;
    const parsedRange = parseHttpByteRange(rawRangeHeader, stat.size);
    if (parsedRange.kind === "invalid") {
      res.writeHead(416, {
        "Content-Range": `bytes */${stat.size}`,
        "Accept-Ranges": "bytes",
      });
      res.end();
      return true;
    }
    const isSvg = path.extname(safePath).toLowerCase() === ".svg";
    const safeBaseName = path.basename(safePath).replace(/["\r\n]/g, "_");
    const isPartial = parsedRange.kind === "range";
    const contentLength = isPartial ? parsedRange.end - parsedRange.start + 1 : stat.size;
    const headers: Record<string, string> = {
      "Content-Type": isDownload ? "application/octet-stream" : guessBridgeMediaMime(safePath),
      "Content-Length": String(contentLength),
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, max-age=60",
      "X-Content-Type-Options": "nosniff",
    };
    if (isPartial) {
      headers["Content-Range"] = `bytes ${parsedRange.start}-${parsedRange.end}/${stat.size}`;
    }
    if (isSvg || isDownload) {
      headers["Content-Security-Policy"] = "sandbox";
      headers["Content-Disposition"] = isDownload ? `attachment; filename="${safeBaseName}"` : "attachment";
    }
    res.writeHead(isPartial ? 206 : 200, headers);
    if (method === "HEAD") {
      res.end();
      return true;
    }
    const stream = isPartial
      ? createReadStream(safePath, { start: parsedRange.start, end: parsedRange.end })
      : createReadStream(safePath);
    const destroyStream = () => {
      if (!stream.destroyed) {
        stream.destroy();
      }
    };
    res.on("close", destroyStream);
    req.on("aborted", destroyStream);
    stream.on("error", () => {
      if (!res.headersSent) {
        writeJson(res, 500, { error: "Failed to read media file" });
      } else {
        res.destroy();
      }
    });
    stream.pipe(res);
    return true;
  }

  const sendMsgMatch = pathname.match(/^\/api\/agents\/([^/]+)\/messages$/);
  if (sendMsgMatch && method === "POST") {
    const agentId = decodeRouteParam(sendMsgMatch[1], "agentId");
    const body = JsonRecordSchema.parse(await readJsonBody(req));
    const parsed = SendMessageInputSchema.parse({ ...body, agentId });
    const targetAgent = orchestrator.listAgents().find((item) => item.id === agentId);
    if (!targetAgent) {
      writeJson(res, 404, { error: "Agent not found" });
      return true;
    }
    if (!validateAuthorizedAttachmentPaths(orchestrator, res, parsed.attachmentPaths, targetAgent)) {
      return true;
    }
    try {
      const result = await orchestrator.sendMessage(parsed);
      writeJson(res, 202, parsed.operationId ? { ...result, operationId: parsed.operationId } : result);
    } catch (error) {
      if (!(error instanceof MessageOperationConflict)) throw error;
      writeJson(res, 409, { error: error.message });
    }
    return true;
  }

  const cancelTurn = pathname.match(/^\/api\/agents\/([^/]+)\/turns\/([^/]+)\/abort$/);
  if (cancelTurn && method === "POST") {
    const aborted = orchestrator.abortTurn(
      decodeRouteParam(cancelTurn[1], "agentId"),
      decodeRouteParam(cancelTurn[2], "userMessageId"),
    );
    writeJson(res, 200, { aborted });
    return true;
  }
  const abortMatch = pathname.match(/^\/api\/agents\/([^/]+)\/abort$/);
  if (abortMatch && method === "POST") {
    const agentId = decodeRouteParam(abortMatch[1], "agentId");
    const aborted = orchestrator.abortAgent(agentId);
    writeJson(res, 200, { aborted });
    return true;
  }

  const clearErrorMatch = pathname.match(/^\/api\/agents\/([^/]+)\/clear-error$/);
  if (clearErrorMatch && method === "POST") {
    const agentId = decodeRouteParam(clearErrorMatch[1], "agentId");
    if (
      !(await auth.requireAdminPinHttp(req, res, `Clear error state on agent "${agentId}"`, {
        tier: "daily",
      }))
    ) {
      return true;
    }
    const agent = orchestrator.clearAgentError(agentId);
    if (!agent) {
      writeJson(res, 404, { error: "Agent not found" });
      return true;
    }
    writeJson(res, 200, { agent });
    return true;
  }

  const filesMatch = pathname.match(/^\/api\/agents\/([^/]+)\/files$/);
  if (filesMatch && method === "GET") {
    const agentId = decodeRouteParam(filesMatch[1], "agentId");
    const targetAgent = orchestrator.listAgents().find((item) => item.id === agentId);
    if (!targetAgent) {
      writeJson(res, 404, { error: "Agent not found" });
      return true;
    }
    const subPath = url.searchParams.get("subPath") ?? undefined;
    const files = orchestrator.listFiles(agentId, subPath);
    writeJson(res, 200, { files });
    return true;
  }

  const filePreviewMatch = pathname.match(/^\/api\/agents\/([^/]+)\/file$/);
  if (filePreviewMatch && method === "GET") {
    const agentId = decodeRouteParam(filePreviewMatch[1], "agentId");
    const targetAgent = orchestrator.listAgents().find((item) => item.id === agentId);
    if (!targetAgent) {
      writeJson(res, 404, { error: "Agent not found" });
      return true;
    }
    const relPath = url.searchParams.get("path") ?? "";
    const preview = orchestrator.readFilePreview(agentId, relPath);
    writeJson(res, 200, { preview });
    return true;
  }

  if (pathname === "/api/command-center/overview" && method === "GET") {
    writeJson(res, 200, { overview: orchestrator.getCommandCenterOverview() });
    return true;
  }

  if (pathname === "/api/memories/graph" && method === "GET") {
    const rawLimit = url.searchParams.get("limit")?.trim();
    const parsedLimit = rawLimit ? Number.parseInt(rawLimit, 10) : undefined;
    const rawScope = url.searchParams.get("scope")?.trim();
    const scope = rawScope ? MemoryScopeSchema.parse(rawScope) : undefined;
    const query = MemoryGraphQuerySchema.parse({
      agentId: url.searchParams.get("agentId")?.trim() || undefined,
      scope,
      since: url.searchParams.get("since")?.trim() || undefined,
      until: url.searchParams.get("until")?.trim() || undefined,
      asOf: url.searchParams.get("asOf")?.trim() || undefined,
      includeSuperseded: url.searchParams.has("includeSuperseded")
        ? url.searchParams.get("includeSuperseded") !== "false"
        : undefined,
      limit: Number.isFinite(parsedLimit) ? parsedLimit : undefined,
      includeTagLinks: url.searchParams.has("includeTagLinks")
        ? url.searchParams.get("includeTagLinks") !== "false"
        : undefined,
    });
    writeJson(res, 200, { graph: orchestrator.getMemoryGraph(query) });
    return true;
  }

  if (pathname === "/api/memories/correction-preview" && method === "POST") {
    const body = MemoryCorrectionPreviewInputSchema.parse(await readJsonBody(req));
    const preview = orchestrator.previewMemoryCorrectionImpact(body);
    writeJson(res, 200, { preview });
    return true;
  }

  if (pathname === "/api/memories/correction-apply" && method === "POST") {
    const body = MemoryCorrectionApplyInputSchema.parse(await readJsonBody(req));
    if (
      (body.mode === "global-preference" || body.scope === "shared-global") &&
      !(await auth.requireAdminPinHttp(req, res, "Apply global-preference memory correction", {
        tier: "sensitive",
      }))
    ) {
      return true;
    }
    const actor = ctx.authContext.deviceId ? `Device ${ctx.authContext.deviceId}` : "Owner";
    const result = orchestrator.applyMemoryCorrectionWithScope(body, actor);
    writeJson(res, 200, { result });
    return true;
  }

  const memoriesCorrectionPreviewMatch = pathname.match(
    /^\/api\/agents\/([^/]+)\/memories\/correction-preview$/,
  );
  if (memoriesCorrectionPreviewMatch && method === "POST") {
    const agentId = decodeRouteParam(memoriesCorrectionPreviewMatch[1], "agentId");
    const body = JsonRecordSchema.parse(await readJsonBody(req));
    const parsed = MemoryCorrectionPreviewInputSchema.parse({ ...body, agentId });
    const preview = orchestrator.previewMemoryCorrectionImpact(parsed);
    writeJson(res, 200, { preview });
    return true;
  }

  const memoriesCorrectionApplyMatch = pathname.match(/^\/api\/agents\/([^/]+)\/memories\/correction-apply$/);
  if (memoriesCorrectionApplyMatch && method === "POST") {
    const agentId = decodeRouteParam(memoriesCorrectionApplyMatch[1], "agentId");
    const body = JsonRecordSchema.parse(await readJsonBody(req));
    const parsed = MemoryCorrectionApplyInputSchema.parse({ ...body, agentId });
    if (
      (parsed.mode === "global-preference" || parsed.scope === "shared-global") &&
      !(await auth.requireAdminPinHttp(req, res, "Apply global-preference memory correction", {
        tier: "sensitive",
      }))
    ) {
      return true;
    }
    const actor = ctx.authContext.deviceId ? `Device ${ctx.authContext.deviceId}` : "Owner";
    const result = orchestrator.applyMemoryCorrectionWithScope(parsed, actor);
    writeJson(res, 200, { result });
    return true;
  }

  const memoriesMatch = pathname.match(/^\/api\/agents\/([^/]+)\/memories$/);
  if (memoriesMatch) {
    const agentId = decodeRouteParam(memoriesMatch[1], "agentId");
    if (method === "GET") {
      writeJson(res, 200, { memories: orchestrator.listMemories(agentId) });
      return true;
    }
    if (method === "POST") {
      const body = JsonRecordSchema.parse(await readJsonBody(req));
      const parsed = CreateMemoryInputSchema.parse({ ...body, agentId });
      const memory = orchestrator.createMemory(parsed);
      writeJson(res, 201, { memory });
      return true;
    }
  }

  const deleteMemMatch = pathname.match(/^\/api\/memories\/([^/]+)$/);
  if (deleteMemMatch && method === "DELETE") {
    const memoryId = decodeRouteParam(deleteMemMatch[1], "memoryId");
    if (!(await auth.requireAdminPinHttp(req, res, `Delete memory "${memoryId}"`, { tier: "daily" }))) {
      return true;
    }
    const deleted = orchestrator.deleteMemory(memoryId);
    writeJson(res, deleted ? 200 : 404, { deleted });
    return true;
  }

  const memAccessMatch = pathname.match(/^\/api\/memories\/([^/]+)\/access$/);
  if (memAccessMatch && method === "GET") {
    const memoryId = decodeRouteParam(memAccessMatch[1], "memoryId");
    const preview = orchestrator.previewMemoryAccess(memoryId);
    if (!preview) {
      writeJson(res, 404, { error: "Memory not found" });
      return true;
    }
    writeJson(res, 200, { access: preview });
    return true;
  }

  const memShareMatch = pathname.match(/^\/api\/memories\/([^/]+)\/share$/);
  if (memShareMatch && method === "POST") {
    const memoryId = decodeRouteParam(memShareMatch[1], "memoryId");
    const body = JsonRecordSchema.parse(await readJsonBody(req));
    const parsed = ShareMemoryInputSchema.parse({ ...body, memoryId });
    if (
      !(await auth.requireAdminPinHttp(req, res, `Share memory "${memoryId}" across scopes`, {
        tier: "daily",
      }))
    ) {
      return true;
    }
    const existing = orchestrator.db.getMemory(memoryId);
    if (!existing) {
      writeJson(res, 404, { error: "Memory not found" });
      return true;
    }
    const actor = ctx.authContext.deviceId ? `Device ${ctx.authContext.deviceId}` : "Owner";
    const memory = orchestrator.shareMemory(parsed, actor);
    const access = orchestrator.previewMemoryAccess(memoryId);
    writeJson(res, 200, { memory, access });
    return true;
  }

  const memRevokeMatch = pathname.match(/^\/api\/memories\/([^/]+)\/revoke$/);
  if (memRevokeMatch && method === "POST") {
    const memoryId = decodeRouteParam(memRevokeMatch[1], "memoryId");
    const body = JsonRecordSchema.parse(await readJsonBody(req));
    const parsed = RevokeMemoryShareInputSchema.parse({ ...body, memoryId });
    if (
      !(await auth.requireAdminPinHttp(req, res, `Revoke shared access for memory "${memoryId}"`, {
        tier: "daily",
      }))
    ) {
      return true;
    }
    const existing = orchestrator.db.getMemory(memoryId);
    if (!existing) {
      writeJson(res, 404, { error: "Memory not found" });
      return true;
    }
    const actor = ctx.authContext.deviceId ? `Device ${ctx.authContext.deviceId}` : "Owner";
    const memory = orchestrator.revokeMemoryShare(parsed, actor);
    const access = orchestrator.previewMemoryAccess(memoryId);
    writeJson(res, 200, { memory, access });
    return true;
  }

  if (pathname === "/api/knowledge/architecture" && method === "GET") {
    writeJson(res, 200, { summary: orchestrator.getKnowledgeArchitectureSummary() });
    return true;
  }

  if (pathname === "/api/knowledge/config" && method === "PUT") {
    const parsed = UpdateKnowledgeSyncConfigInputSchema.parse(await readJsonBody(req));
    if (
      !(await auth.requireAdminPinHttp(req, res, "Update Knowledge & Obsidian sync config", {
        tier: "daily",
      }))
    ) {
      return true;
    }
    const config = orchestrator.updateKnowledgeSyncConfig(parsed);
    writeJson(res, 200, { config });
    return true;
  }

  if (pathname === "/api/knowledge/sync" && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Run Obsidian knowledge sync", { tier: "daily" }))) {
      return true;
    }
    const result = orchestrator.scanAndSyncKnowledgeVault();
    writeJson(res, 200, { result });
    return true;
  }

  if (pathname === "/api/knowledge/conflicts/resolve" && method === "POST") {
    const parsed = ResolveKnowledgeConflictInputSchema.parse(await readJsonBody(req));
    if (
      !(await auth.requireAdminPinHttp(req, res, `Resolve knowledge conflict "${parsed.conflictId}"`, {
        tier: "daily",
      }))
    ) {
      return true;
    }
    const conflict = orchestrator.resolveKnowledgeConflict(parsed);
    writeJson(res, conflict ? 200 : 404, { conflict });
    return true;
  }

  if (pathname === "/api/knowledge/index/status" && method === "GET") {
    writeJson(res, 200, { status: orchestrator.getKnowledgeRagStatus() });
    return true;
  }

  if (pathname === "/api/knowledge/index/reindex" && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Re-index Knowledge Base RAG", { tier: "daily" }))) {
      return true;
    }
    const rawBody = await readJsonBody(req).catch(() => ({}));
    const body = z.object({ force: z.boolean().optional() }).parse(rawBody ?? {});
    const result = await orchestrator.reindexKnowledgeBase({ force: body.force });
    writeJson(res, 200, { result });
    return true;
  }

  if (pathname === "/api/knowledge/index/search" && method === "GET") {
    const q = (url.searchParams.get("q") ?? "").trim();
    const limitRaw = Number(url.searchParams.get("limit") ?? 8);
    const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(30, Math.floor(limitRaw)) : 8;
    const rawSource = url.searchParams.get("sourceKind")?.trim() || "";
    const sourceKind =
      rawSource === "obsidian" || rawSource === "shared" || rawSource === "workspace" ? rawSource : undefined;
    const autoIndex = url.searchParams.get("autoIndex") !== "false";
    const hits = await orchestrator.searchKnowledgeBase(q, { limit, sourceKind, autoIndex });
    writeJson(res, 200, { hits });
    return true;
  }

  if (pathname === "/api/notifications" && method === "GET") {
    const limitRaw = Number(url.searchParams.get("limit") ?? 50);
    const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(200, Math.floor(limitRaw)) : 50;
    const unreadOnly = url.searchParams.get("unreadOnly") === "true";
    const rawCategory = url.searchParams.get("category")?.trim();
    const category = rawCategory ? NotificationCategorySchema.parse(rawCategory) : undefined;
    const summary = orchestrator.listNotifications({ limit, unreadOnly, category });
    writeJson(res, 200, summary);
    return true;
  }

  if (pathname === "/api/notifications/read-all" && method === "POST") {
    const updated = orchestrator.markAllNotificationsRead();
    writeJson(res, 200, { updated });
    return true;
  }

  const notifReadMatch = pathname.match(/^\/api\/notifications\/([^/]+)\/read$/);
  if (notifReadMatch && method === "POST") {
    const id = decodeRouteParam(notifReadMatch[1], "notificationId");
    const item = orchestrator.markNotificationRead(id);
    writeJson(res, item ? 200 : 404, { item });
    return true;
  }

  if (pathname === "/api/notifications/preferences" && method === "GET") {
    writeJson(res, 200, { preferences: orchestrator.getNotificationPreferences() });
    return true;
  }

  if (pathname === "/api/notifications/preferences" && method === "PUT") {
    const parsed = UpdateNotificationPreferencesInputSchema.parse(await readJsonBody(req));
    const preferences = orchestrator.updateNotificationPreferences(parsed);
    writeJson(res, 200, { preferences });
    return true;
  }

  if (pathname === "/api/notifications/push-tokens" && method === "POST") {
    const parsed = RegisterPushTokenInputSchema.parse(await readJsonBody(req));
    const device = orchestrator.registerPushToken(parsed);
    writeJson(res, 201, { device });
    return true;
  }

  if (pathname === "/api/notifications/push-tokens" && method === "DELETE") {
    const body = z.object({ expoPushToken: z.string().min(1) }).parse(await readJsonBody(req));
    const deleted = orchestrator.unregisterPushToken(body.expoPushToken);
    writeJson(res, 200, { deleted });
    return true;
  }

  if (pathname === "/api/notifications/escalate-check" && method === "POST") {
    const result = await orchestrator.checkApprovalEscalations();
    writeJson(res, 200, result);
    return true;
  }

  // ---- Swarm Mode (/swarm) ----

  if (pathname === "/api/swarms" && method === "GET") {
    const limitRaw = Number(url.searchParams.get("limit") ?? 30);
    const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(100, Math.floor(limitRaw)) : 30;
    const swarms = orchestrator.listSwarmSessions(limit);
    const total = orchestrator.countSwarmSessions();
    writeJson(res, 200, { swarms, total, hasMore: swarms.length < total });
    return true;
  }

  if (pathname === "/api/swarms" && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Launch Swarm session", { tier: "daily" }))) {
      return true;
    }
    const rawBody = (await readJsonBody(req)) as Record<string, unknown>;
    const awaitCompletion = rawBody?.awaitCompletion === true;
    const parsed = LaunchSwarmInputSchema.parse(rawBody);
    const swarm = await orchestrator.launchSwarm(parsed, { awaitCompletion });
    writeJson(res, 201, { swarm });
    return true;
  }

  const swarmDetailMatch = pathname.match(/^\/api\/swarms\/([^/]+)$/);
  if (swarmDetailMatch && method === "GET") {
    const swarmId = decodeRouteParam(swarmDetailMatch[1], "swarmId");
    const swarm = orchestrator.getSwarmDetail(swarmId);
    writeJson(res, swarm ? 200 : 404, { swarm });
    return true;
  }

  const swarmBoardMatch = pathname.match(/^\/api\/swarms\/([^/]+)\/board$/);
  if (swarmBoardMatch && method === "POST") {
    const swarmId = decodeRouteParam(swarmBoardMatch[1], "swarmId");
    const body = z
      .object({
        author: z.string().trim().min(1).max(80).default("Owner"),
        content: z.string().trim().min(1).max(8000),
      })
      .parse(await readJsonBody(req));
    const message = orchestrator.postSwarmBoardMessage(swarmId, body.author, body.content);
    writeJson(res, 201, { message });
    return true;
  }

  const swarmCancelMatch = pathname.match(/^\/api\/swarms\/([^/]+)\/cancel$/);
  if (swarmCancelMatch && method === "POST") {
    const swarmId = decodeRouteParam(swarmCancelMatch[1], "swarmId");
    const swarm = orchestrator.cancelSwarm(swarmId);
    writeJson(res, swarm ? 200 : 404, { swarm });
    return true;
  }

  // ---- Full MCP Protocol (Resources & Prompts) ----

  const mcpResourcesMatch = pathname.match(/^\/api\/mcp-servers\/([^/]+)\/resources$/);
  if (mcpResourcesMatch && method === "GET") {
    const serverId = decodeRouteParam(mcpResourcesMatch[1], "serverId");
    const resources = await orchestrator.listMcpResources(serverId);
    writeJson(res, 200, { resources });
    return true;
  }

  const mcpReadResourceMatch = pathname.match(/^\/api\/mcp-servers\/([^/]+)\/resources\/read$/);
  if (mcpReadResourceMatch && method === "POST") {
    const serverId = decodeRouteParam(mcpReadResourceMatch[1], "serverId");
    const body = z.object({ uri: z.string().min(1) }).parse(await readJsonBody(req));
    const contents = await orchestrator.readMcpResource(serverId, body.uri);
    writeJson(res, 200, { contents });
    return true;
  }

  const mcpPromptsMatch = pathname.match(/^\/api\/mcp-servers\/([^/]+)\/prompts$/);
  if (mcpPromptsMatch && method === "GET") {
    const serverId = decodeRouteParam(mcpPromptsMatch[1], "serverId");
    const prompts = await orchestrator.listMcpPrompts(serverId);
    writeJson(res, 200, { prompts });
    return true;
  }

  const mcpGetPromptMatch = pathname.match(/^\/api\/mcp-servers\/([^/]+)\/prompts\/get$/);
  if (mcpGetPromptMatch && method === "POST") {
    const serverId = decodeRouteParam(mcpGetPromptMatch[1], "serverId");
    const body = z
      .object({
        name: z.string().min(1),
        arguments: z.record(z.string(), z.string()).optional(),
      })
      .parse(await readJsonBody(req));
    const prompt = await orchestrator.getMcpPrompt(serverId, body.name, body.arguments);
    writeJson(res, 200, { prompt });
    return true;
  }

  // ---- External BYOA / AG-UI Agents ----

  if (pathname === "/api/external-agents" && method === "GET") {
    writeJson(res, 200, { agents: orchestrator.listExternalAgents() });
    return true;
  }

  if (pathname === "/api/external-agents" && method === "POST") {
    if (
      !(await auth.requireAdminPinHttp(req, res, "Register external BYOA/AG-UI agent", { tier: "standard" }))
    ) {
      return true;
    }
    const parsed = CreateExternalAgentInputSchema.parse(await readJsonBody(req));
    const agent = orchestrator.createExternalAgent(parsed);
    writeJson(res, 201, { agent });
    return true;
  }

  const extAgentDeleteMatch = pathname.match(/^\/api\/external-agents\/([^/]+)$/);
  if (extAgentDeleteMatch && method === "DELETE") {
    if (
      !(await auth.requireAdminPinHttp(req, res, "Delete external BYOA/AG-UI agent", { tier: "standard" }))
    ) {
      return true;
    }
    const id = decodeRouteParam(extAgentDeleteMatch[1], "externalAgentId");
    const deleted = orchestrator.deleteExternalAgent(id);
    writeJson(res, 200, { deleted });
    return true;
  }

  const extAgentInvokeMatch = pathname.match(/^\/api\/external-agents\/([^/]+)\/invoke$/);
  if (extAgentInvokeMatch && method === "POST") {
    const id = decodeRouteParam(extAgentInvokeMatch[1], "externalAgentId");
    const body = z
      .object({
        prompt: z.string().min(1),
        threadId: z.string().optional(),
        state: z.record(z.string(), z.unknown()).optional(),
      })
      .parse(await readJsonBody(req));
    const result = await orchestrator.invokeExternalAgent(id, body.prompt, {
      threadId: body.threadId,
      state: body.state,
    });
    writeJson(res, 200, { result });
    return true;
  }

  // ---- Eval Suite & Prompt/Model Comparison ----

  if (pathname === "/api/evals/offline" && method === "POST") {
    const report = orchestrator.runOfflineEvalSuite();
    writeJson(res, 200, { report });
    return true;
  }

  if (pathname === "/api/evals/compare" && method === "POST") {
    const parsed = PromptModelComparisonInputSchema.parse(await readJsonBody(req));
    const comparison = await orchestrator.runPromptModelComparison(parsed);
    writeJson(res, 200, { comparison });
    return true;
  }

  const routinesMatch = pathname.match(/^\/api\/agents\/([^/]+)\/routines$/);
  if (routinesMatch && method === "GET") {
    const agentId = decodeRouteParam(routinesMatch[1], "agentId");
    writeJson(res, 200, { routines: orchestrator.listRoutines(agentId) });
    return true;
  }

  const compactMatch = pathname.match(/^\/api\/threads\/([^/]+)\/compact$/);
  if (compactMatch && method === "POST") {
    const threadId = decodeRouteParam(compactMatch[1], "threadId");
    const thread = orchestrator.compactThread(threadId);
    writeJson(res, 200, { thread });
    return true;
  }

  const branchMatch = pathname.match(/^\/api\/threads\/([^/]+)\/branch$/);
  if (branchMatch && method === "POST") {
    const threadId = decodeRouteParam(branchMatch[1], "threadId");
    const body = BranchThreadBodySchema.parse(await readJsonBody(req));
    try {
      const thread = orchestrator.branchThread(threadId, body.upToMessageId, body.title);
      writeJson(res, 201, { thread });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const status = /not found/i.test(message)
        ? 404
        : /branch point is no longer/i.test(message)
          ? 409
          : 400;
      writeJson(res, status, { error: message });
    }
    return true;
  }

  const checkpointsListMatch = pathname.match(/^\/api\/threads\/([^/]+)\/checkpoints$/);
  if (checkpointsListMatch && method === "GET") {
    const threadId = decodeRouteParam(checkpointsListMatch[1], "threadId");
    writeJson(res, 200, { checkpoints: orchestrator.listThreadCheckpoints(threadId) });
    return true;
  }

  const previewMatch = pathname.match(/^\/api\/checkpoints\/([^/]+)\/preview$/);
  if (previewMatch && method === "GET") {
    const id = decodeRouteParam(previewMatch[1], "checkpointId");
    try {
      writeJson(res, 200, await orchestrator.previewCheckpoint(id));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const status = /not found/i.test(message) ? 404 : 400;
      writeJson(res, status, { error: message });
    }
    return true;
  }

  const checkpointDiffMatch = pathname.match(/^\/api\/checkpoints\/([^/]+)\/diff$/);
  if (checkpointDiffMatch && method === "GET") {
    const id = decodeRouteParam(checkpointDiffMatch[1], "checkpointId");
    const filePath = url.searchParams.get("filePath") ?? undefined;
    try {
      writeJson(res, 200, { diff: await orchestrator.getCheckpointDiff(id, filePath) });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const status = /not found/i.test(message) ? 404 : 400;
      writeJson(res, status, { error: message });
    }
    return true;
  }

  const worktreesListMatch = pathname.match(/^\/api\/agents\/([^/]+)\/worktrees$/);
  if (worktreesListMatch && method === "GET") {
    const agentId = decodeRouteParam(worktreesListMatch[1], "agentId");
    writeJson(res, 200, { worktrees: await orchestrator.listAgentWorktrees(agentId) });
    return true;
  }

  const worktreeDiffMatch = pathname.match(/^\/api\/agents\/([^/]+)\/worktrees\/diff$/);
  if (worktreeDiffMatch && method === "GET") {
    const agentId = decodeRouteParam(worktreeDiffMatch[1], "agentId");
    const branchName = url.searchParams.get("branchName") ?? "";
    try {
      writeJson(res, 200, { diff: await orchestrator.getAgentWorktreeDiff(agentId, branchName) });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      writeJson(res, /not found/i.test(message) ? 404 : 400, { error: message });
    }
    return true;
  }

  const worktreeMergeMatch = pathname.match(/^\/api\/agents\/([^/]+)\/worktrees\/merge$/);
  if (worktreeMergeMatch && method === "POST") {
    const agentId = decodeRouteParam(worktreeMergeMatch[1], "agentId");
    if (
      !(await auth.requireAdminPinHttp(req, res, `Merge subagent worktree for agent "${agentId}"`, {
        tier: "daily",
      }))
    ) {
      return true;
    }
    const body = JsonRecordSchema.parse(await readJsonBody(req));
    const branchName = typeof body.branchName === "string" ? body.branchName : "";
    try {
      const result = await orchestrator.mergeAgentWorktree(agentId, branchName);
      writeJson(res, result.merged ? 200 : 409, { result });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      writeJson(res, /not found/i.test(message) ? 404 : 400, { error: message });
    }
    return true;
  }

  const worktreeDiscardMatch = pathname.match(/^\/api\/agents\/([^/]+)\/worktrees\/discard$/);
  if (worktreeDiscardMatch && method === "POST") {
    const agentId = decodeRouteParam(worktreeDiscardMatch[1], "agentId");
    if (
      !(await auth.requireAdminPinHttp(req, res, `Discard subagent worktree for agent "${agentId}"`, {
        tier: "daily",
      }))
    ) {
      return true;
    }
    const body = JsonRecordSchema.parse(await readJsonBody(req));
    const branchName = typeof body.branchName === "string" ? body.branchName : "";
    try {
      const discarded = await orchestrator.discardAgentWorktree(agentId, branchName);
      writeJson(res, discarded ? 200 : 404, { discarded });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      writeJson(res, 400, { error: message });
    }
    return true;
  }
  const checkpointRestoreMatch = pathname.match(/^\/api\/checkpoints\/([^/]+)\/restore$/);
  if (checkpointRestoreMatch && method === "POST") {
    const checkpointId = decodeRouteParam(checkpointRestoreMatch[1], "checkpointId");
    if (
      !(await auth.requireAdminPinHttp(req, res, `Restore workspace checkpoint "${checkpointId}"`, {
        tier: "daily",
      }))
    ) {
      return true;
    }
    try {
      const result = await orchestrator.restoreCheckpoint(
        checkpointId,
        url.searchParams.get("expectedTree") ?? undefined,
      );
      writeJson(res, 200, { result });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const status = /not found/i.test(message) ? 404 : 400;
      writeJson(res, status, { error: message });
    }
    return true;
  }

  const pinMatch = pathname.match(/^\/api\/messages\/([^/]+)\/pin$/);
  if (pinMatch && method === "POST") {
    const messageId = decodeRouteParam(pinMatch[1], "messageId");
    const message = orchestrator.toggleMessagePin(messageId);
    writeJson(res, message ? 200 : 404, { message });
    return true;
  }

  const reactMatch = pathname.match(/^\/api\/messages\/([^/]+)\/react$/);
  if (reactMatch && method === "POST") {
    const messageId = decodeRouteParam(reactMatch[1], "messageId");
    const body = ReactMessageBodySchema.parse(await readJsonBody(req));
    const message = orchestrator.toggleMessageReaction(messageId, body.emoji || "👍", body.actor || "mobile");
    writeJson(res, message ? 200 : 404, { message });
    return true;
  }

  if (pathname === "/api/interactions" && method === "GET") {
    const agentId = url.searchParams.get("agentId") ?? undefined;
    writeJson(res, 200, { interactions: orchestrator.listInteractions(agentId) });
    return true;
  }

  if (pathname === "/api/interactions/resolve" && method === "POST") {
    const parsed = ResolveInteractionInputSchema.parse(await readJsonBody(req));
    const pending = orchestrator.listInteractions().find((item) => item.id === parsed.interactionId);
    if (
      pending &&
      ((pending.kind === "permission" && pending.toolName === "remote_desktop") ||
        pending.threadId === "remote-desktop")
    ) {
      writeJson(res, 403, {
        error:
          ctx.mode === "vps"
            ? "Remote Desktop approval must be resolved on the VPS host."
            : "Remote Desktop approval must be resolved on the host Mac.",
      });
      return true;
    }
    const requiresConnectSecretPin =
      pending?.kind === "connect_service" &&
      parsed.approved !== false &&
      (Boolean(parsed.secretValue?.trim()) ||
        (parsed.answers !== undefined && Object.keys(parsed.answers).length > 0));
    const isAlwaysPinPermissionTool =
      pending?.kind === "permission" &&
      (pending.toolName === "computer_use" || (pending.toolName?.startsWith("mac_node_") ?? false));
    const privilegedApprovalTools = new Set([
      "mcp_manage_connections",
      "create_agent",
      "update_profile",
      "save_api_key",
    ]);
    const isApprovingPermission = pending?.kind === "permission" && parsed.approved !== false;
    const isPrivilegedPermission =
      isAlwaysPinPermissionTool ||
      (isApprovingPermission &&
        (parsed.alwaysAllow === true ||
          privilegedApprovalTools.has(pending.toolName ?? "") ||
          pending.riskTier === "destructive" ||
          (pending.actionSummary?.startsWith("[High-Risk Command]") ?? false) ||
          (pending.actionSummary?.startsWith("[Policy Gate]") ?? false)));
    if (
      pending &&
      (isPrivilegedPermission || pending.kind === "request_api_key" || requiresConnectSecretPin) &&
      !(await auth.requireAdminPinHttp(
        req,
        res,
        pending.kind === "request_api_key"
          ? `Submit secret credential "${pending.keyName ?? pending.id}"`
          : pending.kind === "connect_service"
            ? `Submit service credentials for "${pending.serverName ?? pending.title}"`
            : parsed.alwaysAllow === true
              ? `Permanently allow permission rule for "${pending.toolName ?? pending.id}"`
              : `Resolve privileged permission for "${pending.toolName ?? pending.id}"`,
        { tier: "sensitive" },
      ))
    ) {
      return true;
    }
    const resolved = orchestrator.resolveInteraction(parsed);
    writeJson(res, resolved ? 200 : 404, { interaction: resolved });
    return true;
  }

  if (pathname === "/api/agent-data/tables" && method === "GET") {
    writeJson(res, 200, { tables: orchestrator.listAgentDataTables() });
    return true;
  }

  if (pathname === "/api/agent-data/query" && method === "POST") {
    const body = AgentDataQueryBodySchema.parse(await readJsonBody(req));
    if (!(await auth.requireAdminPinHttp(req, res, "Execute Agent Data SQL query", { tier: "standard" }))) {
      return true;
    }
    const result = await orchestrator.queryAgentDataAsync(body.sql, body.params ?? []);
    writeJson(res, 200, result);
    return true;
  }

  const agentDataTableDelMatch = pathname.match(/^\/api\/agent-data\/tables\/([^/]+)$/);
  if (agentDataTableDelMatch && method === "DELETE") {
    const tableName = decodeRouteParam(agentDataTableDelMatch[1], "tableName");
    if (
      !(await auth.requireAdminPinHttp(req, res, `Delete agent data table "${tableName}"`, {
        tier: "standard",
      }))
    ) {
      return true;
    }
    const deleted = orchestrator.deleteAgentDataTable(tableName);
    writeJson(res, deleted ? 200 : 404, { deleted });
    return true;
  }

  const threadHideMatch = pathname.match(/^\/api\/threads\/([^/]+)\/hidden$/);
  if (threadHideMatch && method === "POST") {
    const id = decodeRouteParam(threadHideMatch[1], "threadId");
    const body = ThreadHiddenBodySchema.parse(await readJsonBody(req));
    const thread = orchestrator.setThreadHidden(id, body.hidden);
    writeJson(res, 200, { thread });
    return true;
  }

  const threadPinMatch = pathname.match(/^\/api\/threads\/([^/]+)\/pin$/);
  if (threadPinMatch && method === "POST") {
    const id = decodeRouteParam(threadPinMatch[1], "threadId");
    const body = ThreadPinBodySchema.parse(await readJsonBody(req));
    const thread = orchestrator.setThreadPinned(id, body.pinned);
    writeJson(res, 200, { thread });
    return true;
  }

  if (pathname === "/api/prompts" && method === "GET") {
    writeJson(res, 200, { prompts: orchestrator.listPromptTemplates() });
    return true;
  }

  if (pathname === "/api/prompts" && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Create prompt template", { tier: "daily" }))) {
      return true;
    }
    const parsed = CreatePromptTemplateInputSchema.parse(await readJsonBody(req));
    const prompt = orchestrator.createPromptTemplate(parsed);
    writeJson(res, 201, { prompt });
    return true;
  }

  const promptPatchMatch = pathname.match(/^\/api\/prompts\/([^/]+)$/);
  if (promptPatchMatch && method === "PATCH") {
    const id = decodeRouteParam(promptPatchMatch[1], "promptId");
    if (!(await auth.requireAdminPinHttp(req, res, `Update prompt template "${id}"`, { tier: "daily" }))) {
      return true;
    }
    const body = JsonRecordSchema.parse(await readJsonBody(req));
    const parsed = UpdatePromptTemplateInputSchema.parse({ ...body, id });
    const updated = orchestrator.updatePromptTemplate(parsed);
    writeJson(res, updated ? 200 : 404, { prompt: updated });
    return true;
  }

  if (promptPatchMatch && method === "DELETE") {
    const id = decodeRouteParam(promptPatchMatch[1], "promptId");
    if (!(await auth.requireAdminPinHttp(req, res, `Delete prompt template "${id}"`, { tier: "daily" }))) {
      return true;
    }
    const deleted = orchestrator.deletePromptTemplate(id);
    writeJson(res, deleted ? 200 : 404, { deleted });
    return true;
  }

  const threadWindowMatch = pathname.match(/^\/api\/threads\/([^/]+)\/messages\/window$/);
  if (threadWindowMatch && method === "GET") {
    const threadId = decodeRouteParam(threadWindowMatch[1], "threadId");
    const aroundMessageId = url.searchParams.get("aroundMessageId")?.trim() || undefined;
    const beforeRaw = url.searchParams.get("before");
    const afterRaw = url.searchParams.get("after");
    const limitRaw = url.searchParams.get("limit");
    const messages = orchestrator.db.readMessageWindow(threadId, {
      aroundMessageId,
      before: beforeRaw !== null ? Number(beforeRaw) : undefined,
      after: afterRaw !== null ? Number(afterRaw) : undefined,
      limit: limitRaw !== null ? Number(limitRaw) : undefined,
    });
    writeJson(res, 200, { messages });
    return true;
  }

  const memSearchMatch = pathname.match(/^\/api\/agents\/([^/]+)\/memories\/search$/);
  if (memSearchMatch && method === "GET") {
    const agentId = decodeRouteParam(memSearchMatch[1], "agentId");
    const q = (url.searchParams.get("q") ?? "").trim();
    const channelId = url.searchParams.get("channelId")?.trim() || undefined;
    const threadId = url.searchParams.get("threadId")?.trim() || undefined;
    const rawType = url.searchParams.get("memoryType")?.trim() || "";
    const memoryType =
      rawType === "user_profile" ||
      rawType === "episodic" ||
      rawType === "semantic" ||
      rawType === "procedural"
        ? rawType
        : undefined;
    const includeExpired = url.searchParams.get("includeExpired") === "true";
    const includeSuperseded = url.searchParams.get("includeSuperseded") === "true";
    const limitRaw = Number(url.searchParams.get("limit") ?? 20);
    const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(100, Math.floor(limitRaw)) : 20;
    const memories = await orchestrator.searchMemoriesHybrid(agentId, q, {
      limit,
      channelId,
      threadId,
      memoryType,
      includeExpired,
      includeSuperseded,
    });
    writeJson(res, 200, { memories });
    return true;
  }

  if (pathname === "/api/waits" && method === "GET") {
    const agentId = url.searchParams.get("agentId") ?? undefined;
    writeJson(res, 200, { waits: orchestrator.listAgentWaits(agentId) });
    return true;
  }

  if (pathname === "/api/waits" && method === "POST") {
    const parsed = CreateAgentWaitInputSchema.parse(await readJsonBody(req));
    const wait = orchestrator.createAgentWait(parsed);
    writeJson(res, 201, { wait });
    return true;
  }

  const waitDelMatch = pathname.match(/^\/api\/waits\/([^/]+)$/);
  if (waitDelMatch && method === "DELETE") {
    const id = decodeRouteParam(waitDelMatch[1], "waitId");
    const queryStatus = url.searchParams.get("status");
    const body = WaitCloseBodySchema.parse(await readJsonBody(req));
    const status =
      queryStatus !== null && queryStatus !== ""
        ? WaitCloseStatusSchema.parse(queryStatus)
        : (body.status ?? "cancelled");
    const wait = orchestrator.closeAgentWait(id, status);
    writeJson(res, wait ? 200 : 404, { wait });
    return true;
  }

  const importCliHistoryMatch = pathname.match(/^\/api\/agents\/([^/]+)\/import-cli-history$/);
  if (importCliHistoryMatch && method === "POST") {
    const agentId = decodeRouteParam(importCliHistoryMatch[1], "agentId");
    if (
      !(await auth.requireAdminPinHttp(req, res, `Import CLI history into agent "${agentId}"`, {
        tier: "daily",
      }))
    ) {
      return true;
    }
    const result = await orchestrator.importCliHistory(agentId);
    writeJson(res, 200, { result });
    return true;
  }

  const duplicateAgentMatch = pathname.match(/^\/api\/agents\/([^/]+)\/duplicate$/);
  if (duplicateAgentMatch && method === "POST") {
    const agentId = decodeRouteParam(duplicateAgentMatch[1], "agentId");
    const existing = orchestrator.listAgents().find((item) => item.id === agentId);
    if (existing) {
      const serverCfg = orchestrator.getServerSettings();
      const isPrivilegedProvider =
        existing.providerId === "custom-acp" ||
        existing.providerId.startsWith("custom:") ||
        existing.providerId.startsWith("acp:") ||
        serverCfg.customAcpAgents.some((item) => item.id === existing.providerId) ||
        serverCfg.customProviders.some((item) => item.id === existing.providerId);
      const isPrivileged =
        isAutonomousPermissionMode(existing.permissionMode) ||
        existing.computerUse ||
        Boolean(existing.customCommand?.trim()) ||
        Boolean(existing.mandatePolicy?.trim()) ||
        existing.systemPromptLocked === true ||
        existing.runtimePolicy !== undefined ||
        existing.allowedFolders.some((folder) => folder.trim().length > 0) ||
        existing.excludedFolders.some((folder) => folder.trim().length > 0) ||
        isPrivilegedProvider ||
        !isWithinDir(existing.workspacePath, orchestrator.workspaceManager.baseRoot);
      if (
        isPrivileged &&
        !(await auth.requireAdminPinHttp(req, res, `Duplicate privileged agent "${existing.name}"`, {
          tier: "critical",
        }))
      ) {
        return true;
      }
    }
    const agent = orchestrator.duplicateAgent(agentId);
    writeJson(res, 201, { agent });
    return true;
  }

  const skillsAgentMatch = pathname.match(/^\/api\/agents\/([^/]+)\/skills$/);
  if (skillsAgentMatch && method === "GET") {
    const agentId = decodeRouteParam(skillsAgentMatch[1], "agentId");
    writeJson(res, 200, { skills: orchestrator.listSkills(agentId) });
    return true;
  }

  const filesPreviewMatch = pathname.match(/^\/api\/agents\/([^/]+)\/files\/preview$/);
  if (filesPreviewMatch && method === "GET") {
    const agentId = decodeRouteParam(filesPreviewMatch[1], "agentId");
    const relPath = url.searchParams.get("path") ?? "";
    const preview = orchestrator.readFilePreview(agentId, relPath);
    writeJson(res, 200, { preview });
    return true;
  }

  const agentPinsMatch = pathname.match(/^\/api\/agents\/([^/]+)\/pins$/);
  if (agentPinsMatch && method === "GET") {
    const agentId = decodeRouteParam(agentPinsMatch[1], "agentId");
    writeJson(res, 200, { pins: orchestrator.listPinnedMessagesForAgent(agentId) });
    return true;
  }

  if (pathname === "/api/workspace/transfer" && method === "POST") {
    const body = z
      .object({
        fromAgentId: z.string().min(1),
        toAgentId: z.string().min(1),
        relativePath: z.string().min(1),
      })
      .parse(await readJsonBody(req));
    if (
      !(await auth.requireAdminPinHttp(req, res, "Transfer workspace file between agents", { tier: "daily" }))
    ) {
      return true;
    }
    const copiedPath = orchestrator.transferFileBetweenAgents(
      body.fromAgentId,
      body.toAgentId,
      body.relativePath,
    );
    writeJson(res, 200, { path: copiedPath });
    return true;
  }

  if (pathname === "/api/skills" && method === "GET") {
    const includeArchived =
      url.searchParams.get("includeArchived") === "true" || url.searchParams.get("includeArchived") === "1";
    writeJson(res, 200, { skills: orchestrator.listAllSkills({ includeArchived }) });
    return true;
  }

  if (pathname === "/api/skills/review" && method === "GET") {
    writeJson(res, 200, { pairs: orchestrator.listSkillOverlapPairs() });
    return true;
  }

  if (pathname === "/api/skills/review/preview" && method === "POST") {
    const body = z
      .object({ leftPath: z.string().min(1), rightPath: z.string().min(1) })
      .parse(await readJsonBody(req));
    writeJson(res, 200, { preview: orchestrator.previewSkillMerge(body.leftPath, body.rightPath) });
    return true;
  }

  if (pathname === "/api/skills/review/merge" && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Archive overlapping skill", { tier: "standard" }))) {
      return true;
    }
    const parsed = ConfirmSkillMergeInputSchema.parse(await readJsonBody(req));
    writeJson(res, 200, { preview: orchestrator.confirmSkillMerge(parsed) });
    return true;
  }

  if (
    (pathname === "/api/skills" && method === "DELETE") ||
    (pathname === "/api/skills/delete" && method === "POST")
  ) {
    if (!(await auth.requireAdminPinHttp(req, res, "Delete skill", { tier: "standard" }))) {
      return true;
    }
    const body = z.object({ skillPath: z.string().min(1) }).parse(await readJsonBody(req));
    const result = orchestrator.deleteSkillFile(body.skillPath);
    writeJson(res, 200, { result });
    return true;
  }

  if (pathname === "/api/skills/inspect-source" && method === "POST") {
    const body = z.object({ source: z.string().trim().min(1).max(500) }).parse(await readJsonBody(req));
    const skills = await orchestrator.inspectSkillSource(body.source);
    writeJson(res, 200, { skills });
    return true;
  }

  if (pathname === "/api/skills/import-zip" && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Import skill ZIP archive", { tier: "standard" }))) {
      return true;
    }
    const body = z
      .object({
        zipBase64: z.string().min(1),
        agentId: z.string().min(1).optional(),
        sourceLabel: z.string().max(200).optional(),
      })
      .parse(await readJsonBody(req));
    const skill = orchestrator.importSkillZipPackage(body);
    writeJson(res, 201, { skill });
    return true;
  }

  if (pathname === "/api/skills/marketplace" && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Install marketplace skill", { tier: "standard" }))) {
      return true;
    }
    const parsed = InstallMarketplaceSkillInputSchema.parse(await readJsonBody(req));
    const skill = orchestrator.installMarketplaceSkill(parsed);
    writeJson(res, 201, { skill });
    return true;
  }

  if (pathname === "/api/skills/from-url" && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Install skill from URL", { tier: "standard" }))) {
      return true;
    }
    const body = z
      .object({
        url: z.string().trim().min(1).max(500),
        agentId: z.string().min(1).optional(),
        selectedSlugs: z.array(z.string().min(1)).optional(),
      })
      .parse(await readJsonBody(req));
    const skill = await orchestrator.installSkillFromUrl(body.url, body.agentId, body.selectedSlugs);
    writeJson(res, 201, { skill });
    return true;
  }

  if (pathname === "/api/skills/studio/detail" && method === "POST") {
    const body = z.object({ skillPath: z.string().min(1) }).parse(await readJsonBody(req));
    const detail = orchestrator.getSkillStudioDetail(body.skillPath);
    writeJson(res, 200, { detail });
    return true;
  }

  if (pathname === "/api/skills/studio/save" && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Save skill in Skill Studio", { tier: "daily" }))) {
      return true;
    }
    const parsed = SaveSkillStudioInputSchema.parse(await readJsonBody(req));
    const detail = orchestrator.saveSkillStudioContent(parsed);
    writeJson(res, 200, { detail });
    return true;
  }

  if (pathname === "/api/skills/studio/rollback" && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Rollback skill revision", { tier: "daily" }))) {
      return true;
    }
    const parsed = RollbackSkillRevisionInputSchema.parse(await readJsonBody(req));
    const detail = orchestrator.rollbackSkillRevision(parsed);
    writeJson(res, 200, { detail });
    return true;
  }

  if (pathname === "/api/skills/studio/pin" && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Update skill pin state", { tier: "daily" }))) {
      return true;
    }
    const body = z
      .object({ skillPath: z.string().min(1), pinned: z.boolean() })
      .parse(await readJsonBody(req));
    const detail = orchestrator.setSkillPinnedState(body.skillPath, body.pinned);
    writeJson(res, 200, { detail });
    return true;
  }

  if (pathname === "/api/skills/studio/restore" && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Restore archived skill", { tier: "daily" }))) {
      return true;
    }
    const body = z.object({ skillPath: z.string().min(1) }).parse(await readJsonBody(req));
    const detail = orchestrator.restoreArchivedSkillState(body.skillPath);
    writeJson(res, 200, { detail });
    return true;
  }

  if (pathname === "/api/skills/studio/test" && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Test skill in Skill Studio", { tier: "daily" }))) {
      return true;
    }
    const parsed = TestSkillStudioInputSchema.parse(await readJsonBody(req));
    const result = await orchestrator.testSkillInStudio(parsed);
    writeJson(res, 200, { result });
    return true;
  }

  if (pathname === "/api/skills/studio/record-to-skill" && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Save recorded browser skill", { tier: "daily" }))) {
      return true;
    }
    const parsed = SaveRecordedBrowserSkillInputSchema.parse(await readJsonBody(req));
    const result = orchestrator.saveRecordedBrowserSkill(parsed);
    writeJson(res, 201, { result });
    return true;
  }

  if (pathname === "/api/skills/studio/run-recorded" && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Run recorded browser skill", { tier: "daily" }))) {
      return true;
    }
    const parsed = RunRecordedBrowserSkillInputSchema.parse(await readJsonBody(req));
    const result = await orchestrator.runRecordedBrowserSkill(parsed);
    writeJson(res, 200, { result });
    return true;
  }

  if (pathname === "/api/skills/studio/apply-repair" && method === "POST") {
    if (
      !(await auth.requireAdminPinHttp(req, res, "Apply recorded skill auto-repair patch", { tier: "daily" }))
    ) {
      return true;
    }
    const parsed = ApplyRecordedSkillRepairInputSchema.parse(await readJsonBody(req));
    const detail = orchestrator.applyRecordedSkillRepair(parsed);
    writeJson(res, 200, { detail });
    return true;
  }

  if (pathname === "/api/task-leases" && method === "GET") {
    const namespace = url.searchParams.get("namespace")?.trim() || undefined;
    const rawStatus = url.searchParams.get("status")?.trim();
    const status = rawStatus ? TaskLeaseStatusSchema.parse(rawStatus) : undefined;
    const includeTerminal = url.searchParams.get("includeTerminal") === "true";
    const leases = orchestrator.listTaskLeases({ namespace, status, includeTerminal });
    writeJson(res, 200, { leases });
    return true;
  }

  const releaseLeaseMatch = pathname.match(/^\/api\/task-leases\/([^/]+)\/release$/);
  if (releaseLeaseMatch && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Release task lease", { tier: "daily" }))) {
      return true;
    }
    const leaseId = decodeRouteParam(releaseLeaseMatch[1], "leaseId");
    const lease = orchestrator.forceReleaseTaskLease(leaseId);
    writeJson(res, 200, { lease });
    return true;
  }

  const threadClearMatch = pathname.match(/^\/api\/threads\/([^/]+)\/clear$/);
  if (threadClearMatch && method === "POST") {
    const threadId = decodeRouteParam(threadClearMatch[1], "threadId");
    const thread = orchestrator.clearThreadMessages(threadId);
    writeJson(res, 200, { thread });
    return true;
  }

  if (pathname === "/api/mailbox") {
    if (method === "GET") {
      const agentId = url.searchParams.get("agentId")?.trim() || undefined;
      writeJson(res, 200, { items: orchestrator.listAgentMail(agentId) });
      return true;
    }
    if (method === "POST") {
      const parsed = SendAgentMailInputSchema.parse(await readJsonBody(req));
      const allAgents = orchestrator.listAgents();
      const targetAgent = allAgents.find((item) => item.id === parsed.toAgentId) ?? null;
      if (!targetAgent) {
        writeJson(res, 404, { error: "Target agent not found" });
        return true;
      }
      if (!validateAuthorizedAttachmentPaths(orchestrator, res, parsed.attachmentPaths, targetAgent)) {
        return true;
      }
      const fromAgent = parsed.fromAgentId ? allAgents.find((item) => item.id === parsed.fromAgentId) : null;
      if (
        parsed.autoTriggerTurn &&
        fromAgent &&
        !isAutonomousPermissionMode(fromAgent.permissionMode) &&
        isAutonomousPermissionMode(targetAgent.permissionMode)
      ) {
        if (
          !(await ctx.auth.requireAdminPinHttp(
            req,
            res,
            `Trigger full-access agent "${targetAgent.name}" from "${fromAgent.name}" via mailbox`,
            { tier: "sensitive" },
          ))
        ) {
          return true;
        }
      }
      const item = await orchestrator.sendAgentMail(parsed, { triggerOrigin: "owner" });
      writeJson(res, 201, { item });
      return true;
    }
  }

  if (pathname === "/api/shared-kv") {
    if (method === "GET") {
      const namespace = url.searchParams.get("namespace")?.trim() || undefined;
      writeJson(res, 200, { items: orchestrator.listSharedKv(namespace) });
      return true;
    }
    if (method === "PUT") {
      if (!(await auth.requireAdminPinHttp(req, res, "Update shared KV entry", { tier: "daily" }))) {
        return true;
      }
      const parsed = SetSharedKvInputSchema.parse(await readJsonBody(req));
      const item = orchestrator.setSharedKv(parsed);
      writeJson(res, 200, { item });
      return true;
    }
    if (method === "DELETE") {
      if (!(await auth.requireAdminPinHttp(req, res, "Delete shared KV entry", { tier: "daily" }))) {
        return true;
      }
      const namespace = url.searchParams.get("namespace") ?? "";
      const key = url.searchParams.get("key") ?? "";
      if (!namespace || !key) {
        writeJson(res, 400, { error: "Missing namespace or key query parameter" });
        return true;
      }
      writeJson(res, 200, { deleted: orchestrator.deleteSharedKv(namespace, key) });
      return true;
    }
  }

  if (pathname === "/api/governance-drafts" && method === "GET") {
    const agentId = url.searchParams.get("agentId")?.trim() || undefined;
    writeJson(res, 200, { drafts: orchestrator.listGovernanceDrafts(agentId) });
    return true;
  }

  if (pathname === "/api/governance-drafts/resolve" && method === "POST") {
    const body = JsonRecordSchema.parse(await readJsonBody(req));
    const triggerOrigin =
      typeof body.triggerOrigin === "string"
        ? (body.triggerOrigin as "owner" | "bridge" | "routine" | "webhook" | "agent")
        : "owner";
    const nonInteractive = body.nonInteractive === true;
    const interactiveUi = body.uiOrigin === "owner-ui" || body.interactiveUi === true;
    if (!interactiveUi || nonInteractive || triggerOrigin !== "owner") {
      writeJson(res, 403, {
        error:
          "Security guardrail: governance drafts can only be resolved interactively by the Owner in the UI.",
      });
      return true;
    }
    const headerPin =
      typeof req.headers["x-sapbot-admin-pin"] === "string" ? req.headers["x-sapbot-admin-pin"] : "";
    const parsed = ResolveGovernanceDraftInputSchema.parse({
      ...body,
      adminPin: typeof body.adminPin === "string" && body.adminPin.trim() ? body.adminPin : headerPin,
    });
    const pinCheck = await ctx.auth.verifyAdminPinValue(
      req,
      parsed.adminPin,
      `${parsed.decision === "approve" ? "Approve" : "Reject"} governance draft "${parsed.draftId}"`,
    );
    if (!pinCheck.ok) {
      if (pinCheck.retryAfterSeconds) {
        res.setHeader("Retry-After", String(pinCheck.retryAfterSeconds));
      }
      writeJson(res, pinCheck.status, {
        error: pinCheck.error,
        retryAfterSeconds: pinCheck.retryAfterSeconds,
      });
      return true;
    }
    try {
      const result = await orchestrator.resolveGovernanceDraft({
        draftId: parsed.draftId,
        decision: parsed.decision,
        adminPin: parsed.adminPin,
        reason: parsed.reason,
        interactiveUi: true,
        nonInteractive: false,
        triggerOrigin: "owner",
        verifyAdminPin: () => ({ ok: true }),
        resolvedBy: "Owner (Remote UI)",
      });
      writeJson(res, 200, result);
    } catch (err) {
      writeJson(res, 409, {
        error: err instanceof Error ? err.message : "Failed to resolve governance draft.",
      });
    }
    return true;
  }

  return false;
}
