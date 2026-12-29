import path from "node:path";
import type {
  Agent,
  AgentReadinessCheck,
  AgentReadinessReport,
  AgentReadinessStatus,
  CapabilityCatalogItem,
  CapabilityGovernanceRecord,
  HostCapabilityReadinessItem,
  ProviderAccount,
  ProviderAvailability,
  ProviderCredentialSummary,
  ReadinessDiagnosticsSummary,
  SkillSummary,
  ToolReadinessCost,
  ToolReadinessImpact,
  ToolReadinessItem,
  ToolReadinessStatus,
} from "@sapbot/contracts";
import { BUILTIN_TOOL_GROUPS } from "@sapbot/contracts";
import type { SapBotDatabase } from "../storage/database.js";
import type { WorkspaceManager } from "../workspace/workspace-manager.js";
import type { ComputerUseStatusData } from "./computer-use.js";
import { readSkillUsageManifest } from "./skill-curator.js";

function skillSlugFromPath(skillPath: string): string {
  return path.basename(path.dirname(skillPath)).toLowerCase();
}

export function buildCapabilityCatalogSummary(params: {
  db: SapBotDatabase;
  workspaceManager: WorkspaceManager;
  providers?: ProviderAvailability[];
}): CapabilityCatalogItem[] {
  const { db, workspaceManager, providers } = params;
  const overrides = db.listCapabilityGovernanceRecords();
  const overrideMap = new Map<string, CapabilityGovernanceRecord>(
    overrides.map((item) => [`${item.kind}:${item.key.toLowerCase()}`, item]),
  );

  const mcpServers = db.listMcpServers();
  const mcpNameSet = new Set(mcpServers.map((s) => s.name.trim().toLowerCase()));
  const mcpIdSet = new Set(mcpServers.map((s) => s.id));
  const availProviderIds = new Set((providers ?? []).filter((p) => p.available).map((p) => p.id));

  const seenSkillKeys = new Set<string>();
  const discoveredSkills: Array<{ slug: string; skill: SkillSummary; ownerAgentId: string | null }> = [];

  for (const skill of workspaceManager.listSkills(workspaceManager.sharedRoot)) {
    const slug = skillSlugFromPath(skill.path);
    if (!slug || seenSkillKeys.has(`shared:${slug}`)) continue;
    seenSkillKeys.add(`shared:${slug}`);
    discoveredSkills.push({ slug, skill, ownerAgentId: null });
  }

  for (const agent of db.listAgents()) {
    for (const skill of workspaceManager.listSkills(agent.workspacePath)) {
      if (skill.scope !== "agent") continue;
      const slug = skillSlugFromPath(skill.path);
      if (!slug || seenSkillKeys.has(`agent:${agent.id}:${slug}`)) continue;
      seenSkillKeys.add(`agent:${agent.id}:${slug}`);
      discoveredSkills.push({ slug, skill, ownerAgentId: agent.id });
    }
  }

  const allKnownSkillSlugs = new Set(discoveredSkills.map((d) => d.slug));

  const computeUnmetDeps = (deps: string[]): string[] => {
    const missing: string[] = [];
    for (const dep of deps) {
      const clean = dep.trim();
      if (!clean) continue;
      if (clean.startsWith("mcp:")) {
        const target = clean.slice(4).trim().toLowerCase();
        if (!mcpNameSet.has(target) && !mcpIdSet.has(target)) missing.push(clean);
      } else if (clean.startsWith("skill:")) {
        const target = clean.slice(6).trim().toLowerCase();
        if (!allKnownSkillSlugs.has(target)) missing.push(clean);
      } else if (clean.startsWith("provider:") && providers) {
        const target = clean.slice(9).trim();
        if (!availProviderIds.has(target)) missing.push(clean);
      }
    }
    return missing;
  };

  const items: CapabilityCatalogItem[] = [];

  for (const entry of discoveredSkills) {
    const gov = overrideMap.get(`skill:${entry.slug}`);
    const deps = gov?.dependencies ?? [];
    items.push({
      id: gov?.id ?? `skill:${entry.slug}`,
      kind: "skill",
      key: entry.slug,
      name: gov?.name ?? entry.skill.name,
      scope: entry.skill.scope,
      source: gov?.source ?? "local",
      version: gov?.version ?? "1.0.0",
      ownerAgentId: gov?.ownerAgentId !== undefined ? gov.ownerAgentId : entry.ownerAgentId,
      allowedAgentIds: gov?.allowedAgentIds ?? [],
      permissionLevel: gov?.permissionLevel ?? "read",
      dependencies: deps,
      verificationStatus: gov?.verificationStatus ?? "unverified",
      verificationNotes: gov?.verificationNotes ?? "",
      enabled: gov?.enabled ?? true,
      updatedAt: gov?.updatedAt ?? new Date().toISOString(),
      installed: true,
      runtimeStatus: gov?.enabled === false ? "disabled" : "available",
      toolCount: 0,
      location: entry.skill.path,
      description: entry.skill.description,
      unmetDependencies: computeUnmetDeps(deps),
    });
  }

  for (const srv of mcpServers) {
    const gov = overrideMap.get(`mcp:${srv.id.toLowerCase()}`);
    const deps = gov?.dependencies ?? [];
    const effectiveEnabled = (gov?.enabled ?? true) && srv.enabled;
    items.push({
      id: gov?.id ?? `mcp:${srv.id}`,
      kind: "mcp",
      key: srv.id,
      name: srv.name,
      scope: srv.transport,
      source: gov?.source ?? (srv.url ? srv.url : (srv.command ?? srv.transport)),
      version: gov?.version ?? "1.0.0",
      ownerAgentId: gov?.ownerAgentId ?? null,
      allowedAgentIds: gov?.allowedAgentIds ?? [],
      permissionLevel: gov?.permissionLevel ?? "external",
      dependencies: deps,
      verificationStatus: gov?.verificationStatus ?? (srv.status === "connected" ? "verified" : "unverified"),
      verificationNotes: gov?.verificationNotes ?? srv.lastError ?? "",
      enabled: effectiveEnabled,
      updatedAt: gov?.updatedAt ?? srv.updatedAt,
      installed: true,
      runtimeStatus: srv.status,
      toolCount: srv.tools.length,
      location: srv.url ?? srv.command ?? null,
      description: `${srv.transport.toUpperCase()} MCP server (${srv.tools.length} tools)`,
      unmetDependencies: computeUnmetDeps(deps),
    });
  }

  return items;
}

function summarizeAccountQuota(
  agent: Agent,
  accounts: ProviderAccount[],
  provider: ProviderAvailability | undefined,
  credential: ProviderCredentialSummary | undefined,
): { check: AgentReadinessCheck; summary: AgentReadinessReport["accountSummary"] } {
  const providerAccounts = accounts.filter((a) => a.providerId === agent.providerId);
  if (providerAccounts.length === 0) {
    if (provider?.authMethod === "local") {
      return {
        check: {
          area: "account_quota",
          label: "Account & Quota",
          status: provider.available ? "ready" : "unverified",
          detail: provider.available
            ? "Local inference runtime requires no subscription quota."
            : "Local endpoint has not been verified/probed on this host yet.",
        },
        summary: {
          accountId: null,
          label: null,
          authType: "local",
          quotaObserved: false,
          remainingPct: null,
          windowLabel: null,
          exhausted: false,
        },
      };
    }
    if (credential?.hasApiKey || credential?.baseUrl) {
      return {
        check: {
          area: "account_quota",
          label: "Account & Quota",
          status: "ready",
          detail: "Configured API-key credential active (usage billed directly by provider).",
        },
        summary: {
          accountId: null,
          label: "API Credential",
          authType: "api-key",
          quotaObserved: false,
          remainingPct: null,
          windowLabel: null,
          exhausted: false,
        },
      };
    }
    return {
      check: {
        area: "account_quota",
        label: "Account & Quota",
        status: provider?.available ? "unverified" : "needs_config",
        detail: provider?.available
          ? "No pooled account record found; quota cannot be verified."
          : `No active account or API key configured for provider "${agent.providerId}".`,
      },
      summary: null,
    };
  }

  const chosen =
    (agent.preferredAccountId
      ? providerAccounts.find((a) => a.id === agent.preferredAccountId)
      : undefined) ??
    providerAccounts.find((a) => a.isActive) ??
    providerAccounts[0];

  if (!chosen) {
    return {
      check: {
        area: "account_quota",
        label: "Account & Quota",
        status: "needs_config",
        detail: "No selectable account available.",
      },
      summary: null,
    };
  }

  const windows = chosen.usageLimits?.windows ?? [];
  let tightestRemaining: number | null = null;
  let tightestLabel: string | null = null;
  if (windows.length > 0) {
    for (const w of windows) {
      const rem = Math.max(0, 100 - w.usedPercent);
      if (tightestRemaining === null || rem < tightestRemaining) {
        tightestRemaining = rem;
        tightestLabel = w.label;
      }
    }
  } else if (chosen.quotaUsedPercent !== null && chosen.quotaUsedPercent !== undefined) {
    tightestRemaining = Math.max(0, 100 - chosen.quotaUsedPercent);
    tightestLabel = chosen.quotaWindowMinutes ? `${chosen.quotaWindowMinutes}m window` : "observed window";
  }

  const quotaObserved = tightestRemaining !== null;
  const now = Date.now();
  const inCooldown = Boolean(chosen.cooldownUntil && Date.parse(chosen.cooldownUntil) > now);
  const exhausted = (tightestRemaining !== null && tightestRemaining <= 0) || inCooldown;
  const hasHealthyFallback = providerAccounts.some((a) => {
    if (a.id === chosen.id) return false;
    const altCooldown = a.cooldownUntil && Date.parse(a.cooldownUntil) > now;
    if (altCooldown) return false;
    if (a.quotaUsedPercent !== null && a.quotaUsedPercent !== undefined && a.quotaUsedPercent >= 100) {
      return false;
    }
    return true;
  });

  let status: AgentReadinessStatus;
  let detail: string;
  if (exhausted && !hasHealthyFallback) {
    status = "needs_config";
    detail = inCooldown
      ? `Account "${chosen.label}" is in rate-limit cooldown until ${chosen.cooldownUntil} with no healthy fallback.`
      : `Account "${chosen.label}" quota is 0% remaining (${tightestLabel ?? "window"}) with no fallback.`;
  } else if (!quotaObserved && chosen.authType === "subscription") {
    status = "unverified";
    detail = `Account "${chosen.label}" signed in, but live quota telemetry has not been observed yet.`;
  } else {
    status = "ready";
    detail = quotaObserved
      ? `Account "${chosen.label}": ${tightestRemaining}% remaining (${tightestLabel ?? "active window"}).`
      : `Account "${chosen.label}" ready (${chosen.authType}).`;
  }

  return {
    check: {
      area: "account_quota",
      label: "Account & Quota",
      status,
      detail,
    },
    summary: {
      accountId: chosen.id,
      label: chosen.label,
      authType: chosen.authType,
      quotaObserved,
      remainingPct: tightestRemaining,
      windowLabel: tightestLabel,
      exhausted,
    },
  };
}

function buildHostCapabilityReadiness(params: {
  db: SapBotDatabase;
  computerUseStatus?: ComputerUseStatusData | null;
  env?: Record<string, string | undefined>;
  checkedAt: string;
}): HostCapabilityReadinessItem[] {
  const { db, computerUseStatus, checkedAt } = params;
  const env = params.env ?? process.env;
  const items: HostCapabilityReadinessItem[] = [];

  // 1. Computer Use readiness (separates enabled config from driver/display availability)
  if (computerUseStatus) {
    if (!computerUseStatus.enabled) {
      items.push({
        id: "computer_use",
        label: "Computer Use",
        category: "computer_use",
        status: "unverified",
        configured: false,
        checkedAt,
        reason: computerUseStatus.reason,
        detail: "Disabled in host settings (enable when desktop GUI automation is needed).",
      });
    } else if (computerUseStatus.ready) {
      items.push({
        id: "computer_use",
        label: "Computer Use",
        category: "computer_use",
        status: "ready",
        configured: true,
        checkedAt,
        reason: "ready",
        detail: `Enabled and ready on ${computerUseStatus.platform}${computerUseStatus.display ? ` (${computerUseStatus.display})` : ""}.`,
      });
    } else {
      items.push({
        id: "computer_use",
        label: "Computer Use",
        category: "computer_use",
        status: "needs_config",
        configured: true,
        checkedAt,
        reason: computerUseStatus.reason,
        detail:
          computerUseStatus.actionableMessage ??
          `Enabled on ${computerUseStatus.platform}, but not ready (${computerUseStatus.reason}).`,
      });
    }
  }

  // 2. Web Search readiness (read-only config/credential inspection; zero external API calls)
  const settings = db.getServerSettings();
  const provider = settings.webSearchProvider ?? "auto";
  const fallbackPolicy = settings.webSearchFallbackPolicy ?? "allow_fallback";
  const vaultItems = db.listVaultItems();
  const configuredVaultId = settings.webSearchVaultItemId?.trim() || "";
  const hasVaultKeyFor = (target: string, allowExplicitSlot: boolean): boolean => {
    if (configuredVaultId) {
      const slot = vaultItems.find((v) => v.id === configuredVaultId);
      if (slot) {
        const hay = `${slot.label} ${slot.domain}`.toLowerCase();
        if (allowExplicitSlot || hay.includes(target)) return true;
      }
    }
    return vaultItems.some((v) => {
      if (v.itemType !== "api-key") return false;
      const hay = `${v.label} ${v.domain} ${v.notes}`.toLowerCase();
      return hay.includes(target);
    });
  };
  const providerReadyMap: Record<string, boolean> = {
    tavily: Boolean(env.TAVILY_API_KEY?.trim() || hasVaultKeyFor("tavily", provider === "tavily")),
    brave: Boolean(
      env.BRAVE_SEARCH_API_KEY?.trim() ||
        env.BRAVE_API_KEY?.trim() ||
        hasVaultKeyFor("brave", provider === "brave"),
    ),
    exa: Boolean(env.EXA_API_KEY?.trim() || hasVaultKeyFor("exa", provider === "exa")),
    perplexity: Boolean(
      env.PERPLEXITY_API_KEY?.trim() ||
        db.getProviderCredential("perplexity")?.apiKey?.trim() ||
        hasVaultKeyFor("perplexity", provider === "perplexity"),
    ),
    searxng: Boolean(settings.webSearchSearxngUrl?.trim() || env.SEARXNG_BASE_URL?.trim()),
    duckduckgo: true,
  };

  if (provider === "auto") {
    const activeConfigured = ["tavily", "brave", "exa", "perplexity", "searxng"].filter(
      (p) => providerReadyMap[p],
    );
    items.push({
      id: "web_search",
      label: "Web Search",
      category: "web_search",
      status: activeConfigured.length > 0 ? "ready" : "unverified",
      configured: activeConfigured.length > 0,
      checkedAt,
      detail:
        activeConfigured.length > 0
          ? `Auto mode configured (${activeConfigured.join(", ")}) with DuckDuckGo fallback.`
          : "Auto mode using keyless DuckDuckGo HTML only (configure Tavily, Brave, Exa, Perplexity, or SearXNG for higher reliability).",
    });
  } else if (providerReadyMap[provider]) {
    items.push({
      id: "web_search",
      label: "Web Search",
      category: "web_search",
      status: "ready",
      configured: true,
      checkedAt,
      detail: `Explicit provider "${provider}" configured (fallback policy: ${fallbackPolicy}).`,
    });
  } else {
    items.push({
      id: "web_search",
      label: "Web Search",
      category: "web_search",
      status: "needs_config",
      configured: false,
      checkedAt,
      reason: "misconfigured",
      detail: `Explicit provider "${provider}" is selected without a configured credential/URL (fallback policy: ${fallbackPolicy}).`,
    });
  }

  // 3. Cached Enterprise Connectors (read-only DB config check; never triggers paid/live API calls or reveals secrets)
  const connectorDefs: Array<{
    key: string;
    label: string;
    inspect: (cfg: Record<string, unknown>) => {
      status: AgentReadinessStatus;
      checkedAt: string | null;
      detail: string;
    };
  }> = [
    {
      key: "github",
      label: "GitHub",
      inspect: (cfg) => {
        const hasToken = typeof cfg.token === "string" && cfg.token.trim().length > 0;
        const login = typeof cfg.login === "string" && cfg.login.trim() ? cfg.login.trim() : null;
        return {
          status: hasToken ? "ready" : "needs_config",
          checkedAt: typeof cfg.updatedAt === "string" ? cfg.updatedAt : null,
          detail: hasToken
            ? `Connected${login ? ` as @${login}` : " with stored token"}.`
            : "Saved GitHub config is missing an access token.",
        };
      },
    },
    {
      key: "google_workspace",
      label: "Google Workspace",
      inspect: (cfg) => {
        const hasAccess = typeof cfg.accessToken === "string" && cfg.accessToken.trim().length > 0;
        const hasRefresh = typeof cfg.refreshToken === "string" && cfg.refreshToken.trim().length > 0;
        const expiresAt = typeof cfg.expiresAt === "string" ? Date.parse(cfg.expiresAt) : Number.NaN;
        const expiredWithoutRefresh = Number.isFinite(expiresAt) && expiresAt <= Date.now() && !hasRefresh;
        const email =
          typeof cfg.accountEmail === "string" && cfg.accountEmail.trim() ? cfg.accountEmail.trim() : null;
        return {
          status: hasAccess && !expiredWithoutRefresh ? "ready" : hasRefresh ? "unverified" : "needs_config",
          checkedAt: typeof cfg.connectedAt === "string" ? cfg.connectedAt : null,
          detail:
            hasAccess && !expiredWithoutRefresh
              ? `Connected${email ? ` (${email})` : ""}.`
              : expiredWithoutRefresh
                ? "OAuth token expired; reconnect Google Workspace."
                : "OAuth credentials incomplete.",
        };
      },
    },
    {
      key: "linkedin",
      label: "LinkedIn",
      inspect: (cfg) => {
        const hasAccess = typeof cfg.accessToken === "string" && cfg.accessToken.trim().length > 0;
        const expiresAt = typeof cfg.expiresAt === "string" ? Date.parse(cfg.expiresAt) : Number.NaN;
        const expired = Number.isFinite(expiresAt) && expiresAt <= Date.now();
        return {
          status: hasAccess && !expired ? "ready" : "needs_config",
          checkedAt: typeof cfg.connectedAt === "string" ? cfg.connectedAt : null,
          detail:
            hasAccess && !expired
              ? "Connected with active OAuth session."
              : "LinkedIn token missing or expired.",
        };
      },
    },
    {
      key: "composio",
      label: "Composio",
      inspect: (cfg) => {
        const hasKey = typeof cfg.apiKey === "string" && cfg.apiKey.trim().length > 0;
        return {
          status: hasKey ? "ready" : "needs_config",
          checkedAt: typeof cfg.updatedAt === "string" ? cfg.updatedAt : null,
          detail: hasKey ? "API key configured." : "Missing Composio API key.",
        };
      },
    },
    {
      key: "1password",
      label: "1Password",
      inspect: (cfg) => ({
        status: cfg.enabled !== false ? "unverified" : "needs_config",
        checkedAt: typeof cfg.updatedAt === "string" ? cfg.updatedAt : null,
        detail: "1Password CLI connector configured (verify with connector probe when needed).",
      }),
    },
    {
      key: "bitwarden",
      label: "Bitwarden",
      inspect: (cfg) => ({
        status: cfg.enabled !== false ? "unverified" : "needs_config",
        checkedAt: typeof cfg.updatedAt === "string" ? cfg.updatedAt : null,
        detail: "Bitwarden CLI connector configured (verify with connector probe when needed).",
      }),
    },
  ];

  let configuredConnectors = 0;
  for (const def of connectorDefs) {
    const stored = db.getConnectorConfig<Record<string, unknown>>(def.key);
    if (!stored) continue;
    configuredConnectors += 1;
    const inspected = def.inspect(stored);
    items.push({
      id: `connector:${def.key}`,
      label: def.label,
      category: "connector",
      status: inspected.status,
      configured: true,
      checkedAt: inspected.checkedAt,
      detail: inspected.detail,
    });
  }

  if (configuredConnectors === 0) {
    items.push({
      id: "connector:none",
      label: "Enterprise Connectors",
      category: "connector",
      status: "unverified",
      configured: false,
      checkedAt: null,
      detail:
        "No enterprise connectors configured (GitHub, Google Workspace, LinkedIn, Composio, Password Managers).",
    });
  }

  return items;
}

function hostStatusToToolStatus(status: AgentReadinessStatus): ToolReadinessStatus {
  return status;
}

function mcpServerSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function recordLatestTimestamp(map: Map<string, string>, key: string, timestamp: string): void {
  const previous = map.get(key);
  if (!previous || Date.parse(timestamp) > Date.parse(previous)) {
    map.set(key, timestamp);
  }
}

function collectLastUsedByKey(db: SapBotDatabase): Map<string, string> {
  const lastUsed = new Map<string, string>();
  const logs = db.listAuditLogs({ category: "tool", limit: 500 }).logs;
  const mcpMatchers = db.listMcpServers().map((srv) => {
    const slug = mcpServerSlug(srv.name);
    return {
      id: srv.id,
      name: srv.name,
      idLower: srv.id.toLowerCase(),
      nameLower: srv.name.trim().toLowerCase(),
      mcpPrefix: slug ? `mcp__${slug}__` : "",
      mcpScope: slug ? `mcp_server:${slug}` : "",
    };
  });

  for (const log of logs) {
    const haystack = `${log.action} ${log.detail}`.toLowerCase();
    for (const group of BUILTIN_TOOL_GROUPS) {
      for (const tool of group.tools) {
        if (!haystack.includes(tool.name.toLowerCase()) && !haystack.includes(tool.label.toLowerCase())) {
          continue;
        }
        recordLatestTimestamp(lastUsed, tool.name, log.timestamp);
      }
    }
    if (haystack.includes("web search") || haystack.includes("web_search")) {
      recordLatestTimestamp(lastUsed, "web_search", log.timestamp);
    }
    if (haystack.includes("computer use") || haystack.includes("computer_use")) {
      recordLatestTimestamp(lastUsed, "computer_use", log.timestamp);
    }
    for (const mcp of mcpMatchers) {
      const matched =
        (mcp.idLower.length > 0 && haystack.includes(mcp.idLower)) ||
        (mcp.mcpPrefix.length > 0 && haystack.includes(mcp.mcpPrefix)) ||
        (mcp.mcpScope.length > 0 && haystack.includes(mcp.mcpScope)) ||
        (mcp.nameLower.length >= 2 && haystack.includes(mcp.nameLower));
      if (!matched) continue;
      recordLatestTimestamp(lastUsed, mcp.id, log.timestamp);
      recordLatestTimestamp(lastUsed, mcp.name, log.timestamp);
    }
  }
  return lastUsed;
}

function webSearchCost(db: SapBotDatabase): ToolReadinessCost {
  const provider = db.getServerSettings().webSearchProvider ?? "auto";
  if (provider === "duckduckgo" || provider === "searxng") return "free";
  if (provider === "tavily" || provider === "brave" || provider === "exa" || provider === "perplexity") {
    return "paid";
  }
  return "unknown";
}

function builtinDependency(toolName: string, groupId: string): { hostId?: string; connectorKey?: string } {
  if (toolName === "web_search" || toolName === "deep_research") return { hostId: "web_search" };
  if (toolName.startsWith("computer_") || toolName.startsWith("mac_")) return { hostId: "computer_use" };
  if (groupId === "connectors-google") return { connectorKey: "google_workspace" };
  if (toolName.startsWith("github_")) return { connectorKey: "github" };
  if (toolName.startsWith("linkedin_")) return { connectorKey: "linkedin" };
  if (toolName.startsWith("composio_")) return { connectorKey: "composio" };
  return {};
}

export function buildToolReadinessItems(params: {
  db: SapBotDatabase;
  hostCapabilities: HostCapabilityReadinessItem[];
  catalogItems: CapabilityCatalogItem[];
}): ToolReadinessItem[] {
  const { db, hostCapabilities, catalogItems } = params;
  const lastUsed = collectLastUsedByKey(db);
  const hostById = new Map(hostCapabilities.map((item) => [item.id, item]));
  const items: ToolReadinessItem[] = [];

  for (const cap of hostCapabilities) {
    const impact: ToolReadinessImpact =
      cap.category === "web_search" || cap.category === "connector" ? "external" : "interactive";
    const cost: ToolReadinessCost =
      cap.id === "web_search" ? webSearchCost(db) : cap.category === "connector" ? "unknown" : "free";
    items.push({
      id: `host:${cap.id}`,
      name: cap.label,
      kind: "host",
      status: hostStatusToToolStatus(cap.status),
      lastUsedAt: lastUsed.get(cap.id) ?? null,
      impact,
      cost,
      readyNow: cap.status === "ready",
      detail: cap.detail,
      reason: cap.reason,
    });
  }

  for (const group of BUILTIN_TOOL_GROUPS) {
    for (const tool of group.tools) {
      const dep = builtinDependency(tool.name, group.id);
      let status: ToolReadinessStatus = "ready";
      let detail = tool.description;
      let reason: string | undefined;
      if (dep.hostId) {
        const host = hostById.get(dep.hostId);
        if (host) {
          status = host.status;
          detail = host.detail;
          reason = host.reason;
        }
      } else if (dep.connectorKey) {
        const host = hostById.get(`connector:${dep.connectorKey}`);
        if (!host) {
          status = "needs_config";
          detail = `${tool.label} needs the ${dep.connectorKey} connector.`;
          reason = "connector_missing";
        } else {
          status = host.status;
          detail = host.detail;
          reason = host.reason;
        }
      }
      const cost: ToolReadinessCost =
        tool.name === "web_search" || tool.name === "deep_research"
          ? webSearchCost(db)
          : tool.risk === "external"
            ? "unknown"
            : "free";
      items.push({
        id: `builtin:${tool.name}`,
        name: tool.label,
        kind: "builtin",
        status,
        lastUsedAt: lastUsed.get(tool.name) ?? null,
        impact: tool.risk,
        cost,
        readyNow: status === "ready",
        detail,
        reason,
      });
    }
  }

  const skillUsageCache = new Map<string, ReturnType<typeof readSkillUsageManifest>>();
  const getSkillUsageManifest = (skillsDir: string) => {
    let manifest = skillUsageCache.get(skillsDir);
    if (!manifest) {
      manifest = readSkillUsageManifest(skillsDir);
      skillUsageCache.set(skillsDir, manifest);
    }
    return manifest;
  };

  for (const catalog of catalogItems) {
    let status: ToolReadinessStatus = "ready";
    let detail = catalog.description || catalog.name;
    let reason: string | undefined;
    if (!catalog.enabled || catalog.verificationStatus === "blocked") {
      status = "blocked";
      detail = catalog.enabled ? "Blocked by capability governance." : "Disabled in the capability catalog.";
      reason = catalog.enabled ? "blocked" : "disabled";
    } else if (catalog.unmetDependencies.length > 0) {
      status = "needs_config";
      detail = `Missing dependencies: ${catalog.unmetDependencies.join(", ")}`;
      reason = "unmet_dependencies";
    } else if (catalog.kind === "mcp" && catalog.runtimeStatus && catalog.runtimeStatus !== "connected") {
      status = catalog.runtimeStatus === "error" ? "needs_config" : "unverified";
      detail = catalog.verificationNotes || `MCP runtime status: ${catalog.runtimeStatus}`;
      reason = catalog.runtimeStatus;
    } else if (catalog.verificationStatus === "unverified") {
      status = "unverified";
      detail = catalog.verificationNotes || "Capability has not been verified yet.";
    } else if (catalog.verificationStatus === "deprecated") {
      status = "blocked";
      detail = "Capability is marked deprecated.";
      reason = "deprecated";
    }

    let lastUsedAt: string | null = null;
    if (catalog.kind === "skill" && catalog.location) {
      const skillsDir = path.dirname(path.dirname(catalog.location));
      const usage = getSkillUsageManifest(skillsDir).skills[catalog.key];
      lastUsedAt = usage?.lastUsedAt ?? null;
    } else if (catalog.kind === "mcp") {
      lastUsedAt = lastUsed.get(catalog.key) ?? lastUsed.get(catalog.name) ?? null;
    }

    items.push({
      id: `${catalog.kind}:${catalog.key}`,
      name: catalog.name,
      kind: catalog.kind,
      status,
      lastUsedAt,
      impact: catalog.permissionLevel,
      cost: catalog.kind === "mcp" ? "unknown" : "free",
      readyNow: status === "ready",
      detail,
      reason,
    });
  }

  return items;
}

export function buildReadinessDiagnostics(params: {
  db: SapBotDatabase;
  workspaceManager: WorkspaceManager;
  providers: ProviderAvailability[];
  hostMode: "local" | "vps";
  macNodeConnected: boolean;
  macNodeMode: "off" | "scoped" | "full-access" | null;
  computerUseStatus?: ComputerUseStatusData | null;
  env?: Record<string, string | undefined>;
}): ReadinessDiagnosticsSummary {
  const { db, workspaceManager, providers, hostMode, macNodeConnected, macNodeMode, computerUseStatus } =
    params;
  const generatedAt = new Date().toISOString();
  const hostCapabilities = buildHostCapabilityReadiness({
    db,
    computerUseStatus,
    env: params.env,
    checkedAt: generatedAt,
  });
  const agents = db.listAgents();
  const accounts = db.listProviderAccounts();
  const credentials = db.listProviderCredentialSummaries();
  const mcpServers = db.listMcpServers();
  const catalogItems = buildCapabilityCatalogSummary({ db, workspaceManager, providers });

  const providerMap = new Map(providers.map((p) => [p.id, p]));
  const credMap = new Map(credentials.map((c) => [c.providerId, c]));

  const reports: AgentReadinessReport[] = [];

  for (const agent of agents) {
    const provider = providerMap.get(agent.providerId);
    const cred = credMap.get(agent.providerId);
    const checks: AgentReadinessCheck[] = [];

    // 1. Model / Provider check
    if (!provider) {
      checks.push({
        area: "provider",
        label: "Model & Provider",
        status: "needs_config",
        detail: `Provider "${agent.providerId}" is not registered on this host.`,
      });
    } else if (provider.available) {
      checks.push({
        area: "provider",
        label: "Model & Provider",
        status: "ready",
        detail: `${provider.displayName} active (${agent.model || provider.defaultModel || "default model"}).`,
      });
    } else {
      const hasPartialAuth = Boolean(cred?.hasApiKey || cred?.baseUrl);
      checks.push({
        area: "provider",
        label: "Model & Provider",
        status: hasPartialAuth ? "unverified" : "needs_config",
        detail: hasPartialAuth
          ? `${provider.displayName} has saved endpoint/credentials but is unverified or unreachable.`
          : `${provider.displayName} is not configured on this host (${provider.note ?? "missing credentials/CLI"}).`,
      });
    }

    // 2. Account & Real Observed Quota check
    const quota = summarizeAccountQuota(agent, accounts, provider, cred);
    checks.push(quota.check);

    // 3. Host Connectivity & Execution Target check
    const runtimePolicy = (agent as { runtimePolicy?: { allowedHosts?: string[] } }).runtimePolicy;
    const allowedHosts = runtimePolicy?.allowedHosts ?? [];
    if (allowedHosts.length > 0 && !allowedHosts.includes(hostMode)) {
      checks.push({
        area: "host",
        label: "Host Connectivity",
        status: "needs_config",
        detail: `Agent runtime policy limits execution to [${allowedHosts.join(", ")}], excluding current host (${hostMode}).`,
      });
    } else if (allowedHosts.includes("mac-node") && (!macNodeConnected || macNodeMode === "off")) {
      checks.push({
        area: "host",
        label: "Host Connectivity",
        status: "needs_config",
        detail: macNodeConnected
          ? "Agent requires Mac Node tools, but Mac Node mode is currently Off."
          : "Agent requires Mac Node relay, which is currently disconnected.",
      });
    } else {
      checks.push({
        area: "host",
        label: "Host Connectivity",
        status: "ready",
        detail:
          macNodeConnected && macNodeMode !== "off"
            ? `Host "${hostMode}" active + Mac Node (${macNodeMode}) connected.`
            : `Host "${hostMode}" active and reachable.`,
      });
    }

    // 4. Enabled MCP Server Health check (respecting Governance Catalog allowlist/enabled)
    const allowedMcp = mcpServers.filter((srv) => {
      if (!srv.enabled) return false;
      return db.isCapabilityAllowedForAgent("mcp", srv.id, agent.id).allowed;
    });
    const errorMcp = allowedMcp.filter((s) => s.status === "error");
    const unprobedMcp = allowedMcp.filter((s) => s.status === "disconnected");
    if (errorMcp.length > 0) {
      checks.push({
        area: "mcp",
        label: "MCP Servers",
        status: "needs_config",
        detail: `Failing MCP server(s): ${errorMcp.map((s) => `${s.name} (${s.lastError ?? "error"})`).join("; ")}`,
      });
    } else if (unprobedMcp.length > 0) {
      checks.push({
        area: "mcp",
        label: "MCP Servers",
        status: "unverified",
        detail: `${unprobedMcp.length} enabled MCP server(s) (${unprobedMcp.map((s) => s.name).join(", ")}) not yet probed.`,
      });
    } else {
      checks.push({
        area: "mcp",
        label: "MCP Servers",
        status: "ready",
        detail:
          allowedMcp.length > 0
            ? `${allowedMcp.length} authorized MCP server(s) connected.`
            : "No active MCP dependencies blocked.",
      });
    }

    // 5. Skills & Governed Dependencies check
    const rawSkills = workspaceManager.listSkills(agent.workspacePath);
    const agentSkillItems = catalogItems.filter((item) => {
      if (item.kind !== "skill") return false;
      const slug = item.key;
      const presentOnDisk = rawSkills.some((s) => skillSlugFromPath(s.path) === slug);
      if (!presentOnDisk) return false;
      return db.isCapabilityAllowedForAgent("skill", slug, agent.id).allowed;
    });
    const unmet = agentSkillItems.flatMap((s) => s.unmetDependencies.map((d) => `${s.name} → ${d}`));
    if (unmet.length > 0) {
      checks.push({
        area: "skills",
        label: "Skills & Dependencies",
        status: "needs_config",
        detail: `Unmet capability dependency: ${unmet.join("; ")}`,
      });
    } else {
      checks.push({
        area: "skills",
        label: "Skills & Dependencies",
        status: "ready",
        detail: `${agentSkillItems.length} authorized skill(s) ready.`,
      });
    }

    // 6. Computer Use readiness check (when enabled on agent)
    if (agent.computerUse && computerUseStatus) {
      if (computerUseStatus.enabled && computerUseStatus.ready) {
        checks.push({
          area: "computer_use",
          label: "Computer Use",
          status: "ready",
          detail: `Host Computer Use ready on ${computerUseStatus.platform}${computerUseStatus.display ? ` (${computerUseStatus.display})` : ""}.`,
        });
      } else if (macNodeConnected && macNodeMode !== "off") {
        checks.push({
          area: "computer_use",
          label: "Computer Use",
          status: "ready",
          detail: `Available remotely via connected Mac Node (${macNodeMode}).`,
        });
      } else {
        checks.push({
          area: "computer_use",
          label: "Computer Use",
          status: "needs_config",
          detail:
            computerUseStatus.actionableMessage ??
            `Agent enables Computer Use, but host Computer Use is not ready (${computerUseStatus.reason}).`,
        });
      }
    }

    const blockers = checks.filter((c) => c.status === "needs_config").map((c) => c.detail);
    const warnings = checks.filter((c) => c.status === "unverified").map((c) => c.detail);
    const overallStatus: AgentReadinessStatus =
      blockers.length > 0 ? "needs_config" : warnings.length > 0 ? "unverified" : "ready";

    reports.push({
      agentId: agent.id,
      agentName: agent.name,
      role: agent.role,
      providerId: agent.providerId,
      model: agent.model || provider?.defaultModel || "",
      status: overallStatus,
      checks,
      blockers,
      warnings,
      accountSummary: quota.summary,
    });
  }

  return {
    generatedAt,
    hostMode,
    macNodeConnected,
    macNodeMode,
    counts: {
      ready: reports.filter((r) => r.status === "ready").length,
      needsConfig: reports.filter((r) => r.status === "needs_config").length,
      unverified: reports.filter((r) => r.status === "unverified").length,
      total: reports.length,
    },
    hostCapabilities,
    tools: buildToolReadinessItems({
      db,
      hostCapabilities,
      catalogItems,
    }),
    agents: reports,
  };
}
