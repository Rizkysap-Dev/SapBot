import { GenerateDailyBriefInputSchema, UpdateDailyBriefConfigInputSchema } from "@sapbot/contracts";
import { z } from "zod";
import { decodeRouteParam, readJsonBody, writeJson } from "../http-helpers.js";
import type { RouteContext } from "./route-context.js";

const DeltaBriefRequestSchema = z.object({
  language: z.enum(["en", "id"]).optional(),
  requireDailyProof: z.boolean().optional(),
});

/** Handle Proactive Daily Brief / Chief-of-Staff HTTP routes (`/api/briefs/*`). */
export async function handleDailyBriefRoutes(ctx: RouteContext): Promise<boolean> {
  const { req, res, url, pathname, method, orchestrator, auth } = ctx;

  if (pathname === "/api/briefs/config") {
    if (method === "GET") {
      writeJson(res, 200, { config: orchestrator.getDailyBriefConfig() });
      return true;
    }
    if (method === "PUT" || method === "PATCH") {
      if (
        !(await auth.requireAdminPinHttp(req, res, "Update Daily Brief configuration", { tier: "daily" }))
      ) {
        return true;
      }
      const parsed = UpdateDailyBriefConfigInputSchema.parse(await readJsonBody(req));
      const config = orchestrator.updateDailyBriefConfig(parsed);
      writeJson(res, 200, { config });
      return true;
    }
  }

  if (pathname === "/api/briefs" && method === "GET") {
    const rawLimit = url.searchParams.get("limit");
    const parsedLimit = rawLimit ? Number(rawLimit) : 20;
    const limit = Number.isFinite(parsedLimit) ? parsedLimit : 20;
    writeJson(res, 200, {
      briefs: orchestrator.listDailyBriefs(limit),
      config: orchestrator.getDailyBriefConfig(),
    });
    return true;
  }

  if (pathname === "/api/briefs/generate" && method === "POST") {
    const raw = await readJsonBody(req).catch(() => ({}));
    const parsed = GenerateDailyBriefInputSchema.parse(raw ?? {});
    const brief = await orchestrator.generateDailyBrief(parsed);
    writeJson(res, 201, { brief });
    return true;
  }

  if (pathname === "/api/briefs/delta" && method === "POST") {
    const raw = await readJsonBody(req).catch(() => ({}));
    const parsed = DeltaBriefRequestSchema.parse(raw ?? {});
    const delta = await orchestrator.generateDeltaDailyBrief({
      language: parsed.language,
      requireDailyProof: parsed.requireDailyProof,
    });
    writeJson(res, 200, { delta });
    return true;
  }

  const singleMatch = /^\/api\/briefs\/([^/]+)$/.exec(pathname);
  if (singleMatch) {
    const briefId = decodeRouteParam(singleMatch[1] ?? "");
    if (method === "GET") {
      const brief = orchestrator.getDailyBrief(briefId);
      if (!brief) {
        writeJson(res, 404, { error: "Daily brief not found." });
        return true;
      }
      writeJson(res, 200, { brief });
      return true;
    }
    if (method === "DELETE") {
      if (!(await auth.requireAdminPinHttp(req, res, `Delete Daily Brief "${briefId}"`, { tier: "daily" }))) {
        return true;
      }
      const deleted = orchestrator.deleteDailyBrief(briefId);
      writeJson(res, deleted ? 200 : 404, { deleted });
      return true;
    }
  }

  return false;
}
