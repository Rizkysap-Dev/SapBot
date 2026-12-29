import {
  AddArtifactCommentInputSchema,
  ArtifactCommentStatusSchema,
  ArtifactKindSchema,
  CreateArtifactInputSchema,
  ResolveArtifactCommentInputSchema,
  UpdateArtifactInputSchema,
} from "@sapbot/contracts";
import { decodeRouteParam, JsonRecordSchema, readJsonBody, writeJson } from "../http-helpers.js";
import type { RouteContext } from "./route-context.js";

/** Handle Wave 17A `/api/artifacts*` routes (Canvas Artifacts, Versioning & Inline Comments). */
export async function handleArtifactRoutes(ctx: RouteContext): Promise<boolean> {
  const { req, res, url, pathname, method, orchestrator } = ctx;

  if (pathname === "/api/artifacts" && method === "GET") {
    const rawKind = url.searchParams.get("kind");
    const kind = rawKind ? ArtifactKindSchema.parse(rawKind) : undefined;
    const rawLimit = Number(url.searchParams.get("limit") ?? 100);
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(200, Math.round(rawLimit))) : 100;
    const filter = {
      agentId: url.searchParams.get("agentId") ?? undefined,
      threadId: url.searchParams.get("threadId") ?? undefined,
      channelId: url.searchParams.get("channelId") ?? undefined,
      projectId: url.searchParams.get("projectId") ?? undefined,
      kind,
    };
    const artifacts = orchestrator.listArtifacts({ ...filter, limit });
    const total = orchestrator.countArtifacts(filter);
    writeJson(res, 200, { artifacts, total, hasMore: artifacts.length < total });
    return true;
  }

  if (pathname === "/api/artifacts" && method === "POST") {
    const parsed = CreateArtifactInputSchema.parse(await readJsonBody(req));
    const artifact = orchestrator.createArtifact(parsed);
    writeJson(res, 201, { artifact });
    return true;
  }

  const versionsMatch = pathname.match(/^\/api\/artifacts\/([^/]+)\/versions$/);
  if (versionsMatch && method === "GET") {
    const artifactId = decodeRouteParam(versionsMatch[1], "artifactId");
    writeJson(res, 200, { versions: orchestrator.listArtifactVersions(artifactId) });
    return true;
  }

  const restoreMatch = pathname.match(/^\/api\/artifacts\/([^/]+)\/versions\/(\d+)\/restore$/);
  if (restoreMatch && method === "POST") {
    const artifactId = decodeRouteParam(restoreMatch[1], "artifactId");
    const version = Number.parseInt(restoreMatch[2] ?? "1", 10);
    const rawBody = await readJsonBody(req);
    const body = rawBody && typeof rawBody === "object" ? (rawBody as Record<string, unknown>) : {};
    const restoredBy = typeof body.restoredBy === "string" ? body.restoredBy : "Owner";
    const artifact = orchestrator.restoreArtifactVersion({ artifactId, version, restoredBy });
    writeJson(res, artifact ? 200 : 404, { artifact });
    return true;
  }

  const commentsMatch = pathname.match(/^\/api\/artifacts\/([^/]+)\/comments$/);
  if (commentsMatch && method === "GET") {
    const artifactId = decodeRouteParam(commentsMatch[1], "artifactId");
    const rawStatus = url.searchParams.get("status");
    const status = rawStatus ? ArtifactCommentStatusSchema.parse(rawStatus) : undefined;
    writeJson(res, 200, { comments: orchestrator.listArtifactComments(artifactId, status) });
    return true;
  }

  if (commentsMatch && method === "POST") {
    const artifactId = decodeRouteParam(commentsMatch[1], "artifactId");
    const body = JsonRecordSchema.parse(await readJsonBody(req));
    const parsed = AddArtifactCommentInputSchema.parse({ ...body, artifactId });
    const comment = orchestrator.addArtifactComment(parsed);
    writeJson(res, 201, { comment });
    return true;
  }

  const commentItemMatch = pathname.match(/^\/api\/artifacts\/([^/]+)\/comments\/([^/]+)$/);
  if (commentItemMatch && method === "PATCH") {
    const commentId = decodeRouteParam(commentItemMatch[2], "commentId");
    const body = JsonRecordSchema.parse(await readJsonBody(req));
    const parsed = ResolveArtifactCommentInputSchema.parse({ ...body, commentId });
    const comment = orchestrator.resolveArtifactComment(parsed);
    writeJson(res, comment ? 200 : 404, { comment });
    return true;
  }

  const artifactMatch = pathname.match(/^\/api\/artifacts\/([^/]+)$/);
  if (artifactMatch && method === "GET") {
    const id = decodeRouteParam(artifactMatch[1], "artifactId");
    const artifact = orchestrator.getArtifact(id);
    writeJson(res, artifact ? 200 : 404, { artifact });
    return true;
  }

  if (artifactMatch && method === "PATCH") {
    const id = decodeRouteParam(artifactMatch[1], "artifactId");
    const body = JsonRecordSchema.parse(await readJsonBody(req));
    const parsed = UpdateArtifactInputSchema.parse({ ...body, id });
    const artifact = orchestrator.updateArtifact(parsed);
    writeJson(res, artifact ? 200 : 404, { artifact });
    return true;
  }

  if (artifactMatch && method === "DELETE") {
    const id = decodeRouteParam(artifactMatch[1], "artifactId");
    const deleted = orchestrator.deleteArtifact(id);
    writeJson(res, deleted ? 200 : 404, { deleted });
    return true;
  }

  return false;
}
