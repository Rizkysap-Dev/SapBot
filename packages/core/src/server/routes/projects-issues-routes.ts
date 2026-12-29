import {
  AddIssueCommentInputSchema,
  CreateProjectInputSchema,
  CreateProjectIssueInputSchema,
  IssuePrioritySchema,
  IssueSortOrderSchema,
  IssueStatusSchema,
  ProjectStatusSchema,
  UpdateProjectInputSchema,
  UpdateProjectIssueInputSchema,
} from "@sapbot/contracts";
import { decodeRouteParam, readJsonBody, writeJson } from "../http-helpers.js";
import type { RouteContext } from "./route-context.js";

/** Handle Projects & Issue Kanban Board HTTP routes (`/api/projects`, `/api/issues`). */
export async function handleProjectsIssuesRoutes(ctx: RouteContext): Promise<boolean> {
  const { req, res, url, pathname, method, orchestrator } = ctx;

  if (pathname === "/api/projects" && method === "GET") {
    const rawStatus = url.searchParams.get("status")?.trim();
    const status = rawStatus ? ProjectStatusSchema.parse(rawStatus) : undefined;
    writeJson(res, 200, { projects: orchestrator.listProjects(status) });
    return true;
  }

  if (pathname === "/api/projects" && method === "POST") {
    const parsed = CreateProjectInputSchema.parse(await readJsonBody(req));
    const project = orchestrator.createProject(parsed);
    writeJson(res, 201, { project });
    return true;
  }

  const projectMatch = /^\/api\/projects\/([^/]+)$/.exec(pathname);
  if (projectMatch) {
    const projectId = decodeRouteParam(projectMatch[1] ?? "");
    if (method === "PATCH") {
      const body = (await readJsonBody(req)) as Record<string, unknown>;
      const parsed = UpdateProjectInputSchema.parse({ ...body, id: projectId });
      const project = orchestrator.updateProject(parsed);
      if (!project) {
        writeJson(res, 404, { error: "Project not found." });
        return true;
      }
      writeJson(res, 200, { project });
      return true;
    }
    if (method === "DELETE") {
      const deleted = orchestrator.deleteProject(projectId);
      writeJson(res, deleted ? 200 : 404, { deleted });
      return true;
    }
  }

  if (pathname === "/api/issues" && method === "GET") {
    const rawStatus = url.searchParams.get("status")?.trim();
    const status = rawStatus ? IssueStatusSchema.parse(rawStatus) : undefined;
    const rawPriority = url.searchParams.get("priority")?.trim();
    const priority = rawPriority ? IssuePrioritySchema.parse(rawPriority) : undefined;
    const rawSort = url.searchParams.get("sort")?.trim();
    const sort = rawSort ? IssueSortOrderSchema.parse(rawSort) : undefined;
    const rawLimit = url.searchParams.get("limit");
    const limit = rawLimit ? Number(rawLimit) : undefined;
    const rawOffset = url.searchParams.get("offset");
    const offset = rawOffset ? Number(rawOffset) : undefined;
    const unassignedParam = url.searchParams.get("unassigned")?.trim().toLowerCase();
    const unassigned = unassignedParam === "true" || unassignedParam === "1";
    const page = orchestrator.listIssuesPage({
      projectId: url.searchParams.get("projectId")?.trim() || undefined,
      status,
      priority,
      assigneeAgentId: url.searchParams.get("assigneeAgentId")?.trim() || undefined,
      unassigned: unassigned || undefined,
      parentIssueId: url.searchParams.get("parentIssueId")?.trim() || undefined,
      channelId: url.searchParams.get("channelId")?.trim() || undefined,
      search: url.searchParams.get("search")?.trim() || undefined,
      sort,
      limit: Number.isFinite(limit) ? limit : 100,
      offset: Number.isFinite(offset) ? offset : undefined,
      cursor: url.searchParams.get("cursor")?.trim() || undefined,
    });
    writeJson(res, 200, page);
    return true;
  }

  if (pathname === "/api/issues" && method === "POST") {
    const parsed = CreateProjectIssueInputSchema.parse(await readJsonBody(req));
    const issue = orchestrator.createIssue(parsed);
    writeJson(res, 201, { issue });
    return true;
  }

  const issueCommentsMatch = /^\/api\/issues\/([^/]+)\/comments$/.exec(pathname);
  if (issueCommentsMatch) {
    const issueId = decodeRouteParam(issueCommentsMatch[1] ?? "");
    if (method === "GET") {
      writeJson(res, 200, { comments: orchestrator.listIssueComments(issueId) });
      return true;
    }
    if (method === "POST") {
      const body = (await readJsonBody(req)) as Record<string, unknown>;
      const parsed = AddIssueCommentInputSchema.parse({ ...body, issueId });
      const comment = orchestrator.addIssueComment(parsed);
      writeJson(res, 201, { comment });
      return true;
    }
  }

  const issueMatch = /^\/api\/issues\/([^/]+)$/.exec(pathname);
  if (issueMatch) {
    const issueId = decodeRouteParam(issueMatch[1] ?? "");
    if (method === "PATCH") {
      const body = (await readJsonBody(req)) as Record<string, unknown>;
      const parsed = UpdateProjectIssueInputSchema.parse({ ...body, id: issueId });
      const issue = orchestrator.updateIssue(parsed);
      if (!issue) {
        writeJson(res, 404, { error: "Issue not found." });
        return true;
      }
      writeJson(res, 200, { issue });
      return true;
    }
    if (method === "DELETE") {
      const deleted = orchestrator.deleteIssue(issueId);
      writeJson(res, deleted ? 200 : 404, { deleted });
      return true;
    }
  }

  return false;
}
