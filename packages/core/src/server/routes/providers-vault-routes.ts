import {
  AnyProviderIdSchema,
  AuditLogCategorySchema,
  CreateProviderAccountInputSchema,
  CreateVaultItemInputSchema,
  PersonalSettingsPatchSchema,
  ProviderCredentialInputSchema,
  ServerSettingsPatchSchema,
  SignInProviderOptionsPatchSchema,
  SubmitProviderAuthCallbackInputSchema,
  UpdateVaultItemInputSchema,
  UsageExportFormatSchema,
} from "@sapbot/contracts";
import { z } from "zod";
import {
  decodeRouteParam,
  isSafeHostedSitePath,
  JsonRecordSchema,
  readJsonBody,
  writeJson,
} from "../http-helpers.js";
import type { RouteContext } from "./route-context.js";

const PutCredentialBodySchema = z.object({
  apiKey: z.string().nullable().optional(),
  baseUrl: z.string().nullable().optional(),
  defaultModel: z.string().nullable().optional(),
});
const SignInBodySchema = z
  .object({
    providerId: AnyProviderIdSchema,
    options: SignInProviderOptionsPatchSchema.optional(),
  })
  .passthrough();
const SignOutBodySchema = z.object({
  providerId: AnyProviderIdSchema,
  accountId: z.string().min(1).optional(),
});

/** Handle providers, accounts, vault, settings, audit logs, usage, updates, and themes routes. */
export async function handleProvidersVaultRoutes(ctx: RouteContext): Promise<boolean> {
  const { req, res, url, pathname, method, orchestrator, auth } = ctx;

  if (method === "GET" && pathname === "/api/providers") {
    const refreshFlag = url.searchParams.get("refresh") ?? url.searchParams.get("forceRefresh");
    const forceRefresh = refreshFlag === "1" || refreshFlag === "true";
    const providers = await orchestrator.listProviders({ forceRefresh });
    writeJson(res, 200, { providers });
    return true;
  }

  const credMatch = pathname.match(/^\/api\/providers\/([^/]+)\/credential$/);
  if (credMatch && method === "PUT") {
    const providerId = AnyProviderIdSchema.parse(decodeRouteParam(credMatch[1], "providerId"));
    const body = PutCredentialBodySchema.parse(await readJsonBody(req));
    if (
      !(await auth.requireAdminPinHttp(req, res, `Update credential for provider ${providerId}`, {
        tier: "sensitive",
      }))
    ) {
      return true;
    }
    const summary = orchestrator.saveCredential({
      providerId,
      apiKey: body.apiKey === null ? "" : body.apiKey,
      baseUrl: body.baseUrl === null ? "" : body.baseUrl,
      defaultModel: body.defaultModel === null ? "" : body.defaultModel,
    });
    writeJson(res, 200, { credential: summary });
    return true;
  }

  if (pathname === "/api/providers/credentials") {
    if (method === "GET") {
      writeJson(res, 200, { credentials: orchestrator.listCredentials() });
      return true;
    }
    if (method === "POST") {
      const parsed = ProviderCredentialInputSchema.parse(await readJsonBody(req));
      if (
        !(await auth.requireAdminPinHttp(req, res, `Save credential for provider ${parsed.providerId}`, {
          tier: "sensitive",
        }))
      ) {
        return true;
      }
      const credential = orchestrator.saveCredential(parsed);
      writeJson(res, 200, { credential });
      return true;
    }
  }

  if (pathname === "/api/providers/probe-local" && method === "GET") {
    const servers = await orchestrator.probeLocalServers();
    writeJson(res, 200, { servers });
    return true;
  }

  const testMatch = pathname.match(/^\/api\/providers\/([^/]+)\/test$/);
  if (testMatch && method === "POST") {
    const providerId = AnyProviderIdSchema.parse(decodeRouteParam(testMatch[1], "providerId"));
    const body = z
      .object({
        model: z.string().trim().max(160).optional(),
        liveTurn: z.boolean().optional(),
      })
      .optional()
      .parse(await readJsonBody(req).catch(() => undefined));
    const result = await orchestrator.testProviderConnection({
      providerId,
      model: body?.model,
      liveTurn: body?.liveTurn,
    });
    writeJson(res, 200, { result });
    return true;
  }

  if (pathname === "/api/readiness" && method === "GET") {
    const refreshFlag = url.searchParams.get("refresh") ?? url.searchParams.get("forceRefresh");
    const forceRefresh = refreshFlag === "1" || refreshFlag === "true";
    const summary = await orchestrator.getReadinessDiagnostics({ forceRefresh });
    writeJson(res, 200, { summary });
    return true;
  }

  if (pathname === "/api/providers/install-cli" && method === "POST") {
    const body = z.object({ providerId: AnyProviderIdSchema }).parse(await readJsonBody(req));
    if (
      !(await auth.requireAdminPinHttp(req, res, `Install CLI for ${body.providerId}`, { tier: "standard" }))
    ) {
      return true;
    }
    const result = await orchestrator.installCli(body.providerId);
    writeJson(res, 200, result);
    return true;
  }

  if (pathname === "/api/providers/remove-cli" && method === "POST") {
    const body = z.object({ providerId: AnyProviderIdSchema }).parse(await readJsonBody(req));
    if (
      !(await auth.requireAdminPinHttp(req, res, `Remove CLI for ${body.providerId}`, { tier: "standard" }))
    ) {
      return true;
    }
    const result = await orchestrator.removeCli(body.providerId);
    writeJson(res, 200, result);
    return true;
  }

  if (pathname === "/api/accounts" && method === "GET") {
    const providerId = url.searchParams.get("providerId") ?? undefined;
    writeJson(res, 200, { accounts: orchestrator.listProviderAccounts(providerId) });
    return true;
  }

  if (pathname === "/api/accounts" && method === "POST") {
    const parsed = CreateProviderAccountInputSchema.parse(await readJsonBody(req));
    if (
      !(await auth.requireAdminPinHttp(
        req,
        res,
        `Create provider account "${parsed.label}" (${parsed.providerId})`,
        { tier: "sensitive" },
      ))
    ) {
      return true;
    }
    const account = orchestrator.createProviderAccount(parsed);
    writeJson(res, 201, { account });
    return true;
  }

  if (pathname === "/api/accounts/sync" && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Sync discovered CLI accounts", { tier: "daily" }))) {
      return true;
    }
    orchestrator.syncDiscoveredCliAccounts();
    const accounts = await orchestrator.refreshProviderAccountsUsage(true);
    writeJson(res, 200, { accounts });
    return true;
  }

  if (pathname === "/api/providers/sign-in" && method === "POST") {
    const body = SignInBodySchema.parse(await readJsonBody(req));
    const options = SignInProviderOptionsPatchSchema.parse(body.options ?? body);
    if (
      !(await auth.requireAdminPinHttp(req, res, `Sign in provider ${body.providerId}`, {
        tier: "sensitive",
      }))
    ) {
      return true;
    }
    const result = await orchestrator.signInProvider(body.providerId, options);
    writeJson(res, 200, result);
    return true;
  }

  if (pathname === "/api/providers/auth-flows" && method === "GET") {
    const providerId = url.searchParams.get("providerId")?.trim();
    if (providerId) {
      writeJson(res, 200, { flow: orchestrator.getProviderAuthFlow(providerId) });
    } else {
      writeJson(res, 200, { flows: orchestrator.listProviderAuthFlows() });
    }
    return true;
  }

  if (pathname === "/api/providers/auth-callback" && method === "POST") {
    const parsed = SubmitProviderAuthCallbackInputSchema.parse(await readJsonBody(req));
    if (
      !(await auth.requireAdminPinHttp(
        req,
        res,
        `Submit provider auth callback "${parsed.providerIdOrFlowId}"`,
        {
          tier: "sensitive",
        },
      ))
    ) {
      return true;
    }
    const result = await orchestrator.submitProviderAuthCallback(
      parsed.providerIdOrFlowId,
      parsed.callbackUrlOrCode,
    );
    writeJson(res, 200, result);
    return true;
  }

  if (pathname === "/api/providers/auth-cancel" && method === "POST") {
    const body = z
      .object({ providerIdOrFlowId: z.string().trim().min(1).max(160) })
      .parse(await readJsonBody(req));
    if (
      !(await auth.requireAdminPinHttp(req, res, `Cancel provider auth flow "${body.providerIdOrFlowId}"`, {
        tier: "sensitive",
      }))
    ) {
      return true;
    }
    const flow = orchestrator.cancelProviderAuthFlow(body.providerIdOrFlowId);
    writeJson(res, 200, { flow });
    return true;
  }

  if (pathname === "/api/providers/sign-out" && method === "POST") {
    const body = SignOutBodySchema.parse(await readJsonBody(req));
    if (
      !(await auth.requireAdminPinHttp(req, res, `Sign out provider ${body.providerId}`, {
        tier: "sensitive",
      }))
    ) {
      return true;
    }
    const result = await orchestrator.signOutProvider(body.providerId, body.accountId);
    writeJson(res, 200, result);
    return true;
  }

  const acctActivateMatch = pathname.match(/^\/api\/accounts\/([^/]+)\/activate$/);
  if (acctActivateMatch && method === "POST") {
    const id = decodeRouteParam(acctActivateMatch[1], "accountId");
    if (!(await auth.requireAdminPinHttp(req, res, `Activate provider account "${id}"`, { tier: "daily" }))) {
      return true;
    }
    const account = orchestrator.activateProviderAccount(id);
    writeJson(res, account ? 200 : 404, { account });
    return true;
  }

  const acctDeleteMatch = pathname.match(/^\/api\/accounts\/([^/]+)$/);
  if (acctDeleteMatch && method === "DELETE") {
    const id = decodeRouteParam(acctDeleteMatch[1], "accountId");
    if (
      !(await auth.requireAdminPinHttp(req, res, `Delete provider account "${id}"`, { tier: "sensitive" }))
    ) {
      return true;
    }
    const deleted = orchestrator.deleteProviderAccount(id);
    writeJson(res, deleted ? 200 : 404, { deleted });
    return true;
  }

  if (pathname === "/api/settings/personal") {
    if (method === "GET") {
      writeJson(res, 200, { settings: orchestrator.getPersonalSettings() });
      return true;
    }
    if (method === "PATCH" || method === "PUT") {
      const patch = PersonalSettingsPatchSchema.parse(await readJsonBody(req));
      const current = orchestrator.getPersonalSettings();
      const changesUpdatePolicy =
        (patch.allowRemoteUpdates !== undefined && patch.allowRemoteUpdates !== current.allowRemoteUpdates) ||
        (patch.autoInstallUpdates !== undefined && patch.autoInstallUpdates !== current.autoInstallUpdates);
      const changesNetworkRoute =
        patch.mobileNetworkRoute !== undefined && patch.mobileNetworkRoute !== current.mobileNetworkRoute;
      if (
        (changesUpdatePolicy || changesNetworkRoute) &&
        !(await auth.requireAdminPinHttp(
          req,
          res,
          changesNetworkRoute ? "Update mobile network route policy" : "Update remote software update policy",
          { tier: "sensitive" },
        ))
      ) {
        return true;
      }
      writeJson(res, 200, { settings: orchestrator.updatePersonalSettings(patch) });
      return true;
    }
  }

  if (pathname === "/api/settings/server") {
    if (method === "GET") {
      writeJson(res, 200, { settings: orchestrator.getServerSettings() });
      return true;
    }
    if (method === "PATCH" || method === "PUT") {
      const patch = ServerSettingsPatchSchema.parse(await readJsonBody(req));
      const current = orchestrator.getServerSettings();
      const hostLabel = ctx.mode === "vps" ? "VPS" : "host Mac";
      if (
        (patch.securityComfortLevel !== undefined &&
          patch.securityComfortLevel !== current.securityComfortLevel) ||
        (patch.adminUnlockTtlMinutes !== undefined &&
          patch.adminUnlockTtlMinutes !== current.adminUnlockTtlMinutes)
      ) {
        if (
          !(await auth.requireAdminPinHttp(req, res, `Update ${hostLabel} Admin security policy`, {
            tier: "critical",
          }))
        ) {
          return true;
        }
      }
      if (
        patch.remoteControlRequireApproval !== undefined &&
        patch.remoteControlRequireApproval !== current.remoteControlRequireApproval
      ) {
        if (
          !(await auth.requireAdminPinHttp(req, res, `Update ${hostLabel} Remote Control approval policy`, {
            tier: "critical",
          }))
        ) {
          return true;
        }
      }
      if (patch.remoteDesktopEnabled === true && !current.remoteDesktopEnabled) {
        if (
          !(await auth.requireAdminPinHttp(req, res, `Enable Remote Desktop on ${hostLabel}`, {
            tier: "sensitive",
          }))
        ) {
          return true;
        }
      }
      if (patch.globalTurboModeEnabled === true && !current.globalTurboModeEnabled) {
        if (
          !(await auth.requireAdminPinHttp(req, res, `Enable Global Turbo Mode on ${hostLabel}`, {
            tier: "critical",
          }))
        ) {
          return true;
        }
      }
      const changesHostPersonality =
        patch.hostPersonality !== undefined && patch.hostPersonality !== current.hostPersonality;
      if (
        changesHostPersonality &&
        !(await auth.requireAdminPinHttp(req, res, `Update ${hostLabel} host-wide personality instructions`, {
          tier: "sensitive",
        }))
      ) {
        return true;
      }
      const changesPrivilegedServerConfig =
        (patch.customAcpAgents !== undefined &&
          JSON.stringify(patch.customAcpAgents) !== JSON.stringify(current.customAcpAgents)) ||
        (patch.customProviders !== undefined &&
          JSON.stringify(patch.customProviders) !== JSON.stringify(current.customProviders)) ||
        (patch.hostedSites !== undefined &&
          JSON.stringify(patch.hostedSites) !== JSON.stringify(current.hostedSites)) ||
        (patch.browserProfiles !== undefined &&
          JSON.stringify(patch.browserProfiles) !== JSON.stringify(current.browserProfiles)) ||
        (patch.monthlyBudgetUsd !== undefined &&
          patch.monthlyBudgetUsd !== current.monthlyBudgetUsd &&
          (patch.monthlyBudgetUsd === 0 ||
            (current.monthlyBudgetUsd > 0 && patch.monthlyBudgetUsd > current.monthlyBudgetUsd))) ||
        (patch.dailyBudgetUsd !== undefined &&
          patch.dailyBudgetUsd !== current.dailyBudgetUsd &&
          (patch.dailyBudgetUsd === 0 ||
            (current.dailyBudgetUsd > 0 && patch.dailyBudgetUsd > current.dailyBudgetUsd))) ||
        (patch.maxTurnCostUsd !== undefined &&
          patch.maxTurnCostUsd !== current.maxTurnCostUsd &&
          (patch.maxTurnCostUsd === 0 ||
            (current.maxTurnCostUsd > 0 && patch.maxTurnCostUsd > current.maxTurnCostUsd))) ||
        (patch.budgetHardStopEnabled === false && current.budgetHardStopEnabled);
      if (
        changesPrivilegedServerConfig &&
        !(await auth.requireAdminPinHttp(req, res, "Update privileged server settings", {
          tier: "sensitive",
        }))
      ) {
        return true;
      }
      if (patch.hostedSites !== undefined) {
        const agentWorkspaces = orchestrator.listAgents().map((item) => item.workspacePath);
        for (const site of patch.hostedSites) {
          if (
            !isSafeHostedSitePath(
              site.directoryPath,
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
        }
      }
      writeJson(res, 200, { settings: orchestrator.updateServerSettings(patch, "Remote owner") });
      return true;
    }
  }

  if (pathname === "/api/audit-logs") {
    if (method === "GET") {
      const rawLimit = url.searchParams.get("limit");
      const rawOffset = url.searchParams.get("offset");
      const rawCategory = url.searchParams.get("category")?.trim();
      const parsedLimit = rawLimit !== null ? Number(rawLimit) : undefined;
      const parsedOffset = rawOffset !== null ? Number(rawOffset) : undefined;
      if (
        (parsedLimit !== undefined && (!Number.isInteger(parsedLimit) || parsedLimit < 1)) ||
        (parsedOffset !== undefined && (!Number.isInteger(parsedOffset) || parsedOffset < 0))
      ) {
        writeJson(res, 400, { error: "Invalid limit or offset query parameter." });
        return true;
      }
      const category = rawCategory ? AuditLogCategorySchema.parse(rawCategory) : undefined;
      const actor = url.searchParams.get("actor")?.trim() || undefined;
      const search = url.searchParams.get("search")?.trim() || undefined;
      const result = orchestrator.listAuditLogs({
        ...(parsedLimit !== undefined ? { limit: parsedLimit } : {}),
        ...(parsedOffset !== undefined ? { offset: parsedOffset } : {}),
        ...(category ? { category } : {}),
        ...(actor ? { actor } : {}),
        ...(search ? { search } : {}),
      });
      writeJson(res, 200, result);
      return true;
    }
    if (method === "DELETE") {
      if (!(await auth.requireAdminPinHttp(req, res, "Clear security audit logs", { tier: "sensitive" }))) {
        return true;
      }
      const actor = ctx.authContext.deviceId ? `Device ${ctx.authContext.deviceId}` : "Owner";
      const cleared = orchestrator.clearAuditLogs(actor);
      writeJson(res, 200, { cleared });
      return true;
    }
  }

  if (pathname === "/api/usage" && method === "GET") {
    const days = Number(url.searchParams.get("days") ?? 30) || 30;
    const refresh = url.searchParams.get("refresh") === "1" || url.searchParams.get("refresh") === "true";
    const summary = await orchestrator.refreshUsageSummary(days, refresh);
    writeJson(res, 200, { summary });
    return true;
  }

  if (pathname === "/api/usage/refresh" && method === "POST") {
    const days = Number(url.searchParams.get("days") ?? 30) || 30;
    const summary = await orchestrator.refreshUsageSummary(days, true);
    writeJson(res, 200, { summary });
    return true;
  }

  if (pathname === "/api/usage" && method === "DELETE") {
    if (!(await auth.requireAdminPinHttp(req, res, "Clear token usage history", { tier: "daily" }))) {
      return true;
    }
    orchestrator.clearUsageEvents();
    writeJson(res, 200, { cleared: true });
    return true;
  }

  if (pathname === "/api/usage/export" && method === "GET") {
    const days = Number(url.searchParams.get("days") ?? 30) || 30;
    const rawFormat = url.searchParams.get("format") ?? "csv";
    const format = UsageExportFormatSchema.parse(rawFormat);
    const exported = orchestrator.exportUsageEvents(days, format);
    if (url.searchParams.get("download") === "1") {
      res.writeHead(200, {
        "Content-Type": exported.contentType,
        "Content-Disposition": `attachment; filename="${exported.filename}"`,
      });
      res.end(exported.content);
      return true;
    }
    writeJson(res, 200, { export: exported });
    return true;
  }

  if (pathname === "/api/updates/check" && method === "GET") {
    const update = await orchestrator.checkForUpdates(ctx.version);
    writeJson(res, 200, { update });
    return true;
  }

  if (pathname === "/api/themes" && method === "GET") {
    writeJson(res, 200, {
      themes: orchestrator.listThemes(),
      activeThemeId: orchestrator.getActiveThemeId(),
    });
    return true;
  }

  if (pathname === "/api/themes/active" && method === "PUT") {
    const body = z.object({ themeId: z.string().min(1) }).parse(await readJsonBody(req));
    const activeThemeId = orchestrator.setActiveThemeId(body.themeId);
    writeJson(res, 200, { activeThemeId });
    return true;
  }

  if (pathname === "/api/vault" && method === "GET") {
    writeJson(res, 200, { items: orchestrator.listVaultItems() });
    return true;
  }

  if (pathname === "/api/vault" && method === "POST") {
    const parsed = CreateVaultItemInputSchema.parse(await readJsonBody(req));
    if (
      !(await auth.requireAdminPinHttp(req, res, `Create vault item "${parsed.label}"`, {
        tier: "sensitive",
      }))
    ) {
      return true;
    }
    const item = orchestrator.createVaultItem(parsed);
    writeJson(res, 201, { item });
    return true;
  }

  if (pathname === "/api/vault/combined-logins" && method === "GET") {
    if (!(await auth.requireAdminPinHttp(req, res, "List combined vault logins", { tier: "sensitive" }))) {
      return true;
    }
    const logins = await orchestrator.listCombinedVaultLogins();
    writeJson(res, 200, { logins });
    return true;
  }

  const vaultItemMatch = pathname.match(/^\/api\/vault\/([^/]+)$/);
  if (vaultItemMatch && method === "DELETE") {
    const id = decodeRouteParam(vaultItemMatch[1], "vaultId");
    if (!(await auth.requireAdminPinHttp(req, res, `Delete vault item "${id}"`, { tier: "sensitive" }))) {
      return true;
    }
    const deleted = orchestrator.deleteVaultItem(id);
    writeJson(res, deleted ? 200 : 404, { deleted });
    return true;
  }

  if (vaultItemMatch && method === "PATCH") {
    const id = decodeRouteParam(vaultItemMatch[1], "vaultId");
    const body = JsonRecordSchema.parse(await readJsonBody(req));
    const parsed = UpdateVaultItemInputSchema.parse({ ...body, id });
    if (!(await auth.requireAdminPinHttp(req, res, `Update vault item "${id}"`, { tier: "sensitive" }))) {
      return true;
    }
    const item = orchestrator.updateVaultItem(parsed);
    writeJson(res, item ? 200 : 404, { item });
    return true;
  }

  const vaultTotpMatch = pathname.match(/^\/api\/vault\/([^/]+)\/totp$/);
  if (vaultTotpMatch && method === "GET") {
    const vaultId = decodeRouteParam(vaultTotpMatch[1], "vaultId");
    if (
      !(await auth.requireAdminPinHttp(req, res, `Read TOTP code for vault item "${vaultId}"`, {
        tier: "sensitive",
      }))
    ) {
      return true;
    }
    const totp = orchestrator.generateVaultTotp(vaultId);
    if (!totp) {
      writeJson(res, 404, { error: "TOTP not configured for vault item" });
      return true;
    }
    writeJson(res, 200, totp);
    return true;
  }

  return false;
}
