import { createHash, randomBytes, randomUUID } from "node:crypto";
import net from "node:net";
import type { CompleteMcpOAuthInput, McpOAuthFlowState, McpServer } from "@sapbot/contracts";
import type { SapBotDatabase } from "../storage/database.js";
import { registerRuntimeSecretValues } from "../tools/secret-redaction.js";
import { safeHttpMcpRequest, validateHttpMcpUrl } from "./mcp-manager.js";

const FLOW_TTL_MS = 15 * 60 * 1000;
const REFRESH_SAFETY_MARGIN_MS = 60 * 1000;
const OAUTH_HTTP_TIMEOUT_MS = 12_000;
const OAUTH_VAULT_PREFIX = "mcp_oauth:";

/** Choose MCP OAuth scopes without requesting unadvertised values or dumping oversized scope lists. */
export function selectMcpOAuthScopes(
  scopesSupported: readonly string[],
  configuredScope?: string | null,
): string | undefined {
  const advertised = scopesSupported.map((scope) => scope.trim()).filter(Boolean);
  if (advertised.length > 0 && advertised.length <= 8) {
    return advertised.join(" ");
  }
  if (advertised.length > 8) {
    const selected: string[] = [];
    if (advertised.includes("offline_access")) selected.push("offline_access");
    for (const scope of (configuredScope ?? "").split(/\s+/)) {
      const trimmed = scope.trim();
      if (trimmed && advertised.includes(trimmed) && !selected.includes(trimmed)) {
        selected.push(trimmed);
      }
    }
    return selected.length > 0 ? selected.join(" ") : undefined;
  }
  return undefined;
}

export interface StoredMcpOAuthRecord {
  serverId: string;
  resourceUrl: string;
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint?: string;
  clientId: string;
  clientSecret?: string;
  redirectUri: string;
  accessToken: string;
  refreshToken?: string;
  tokenType: string;
  scope?: string;
  expiresAt: string | null;
  accountLabel: string | null;
  lastAuthError?: string;
  updatedAt: string;
}

export interface DiscoveredMcpOAuthMetadata {
  resourceUrl: string;
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint?: string;
  scopesSupported: string[];
  codeChallengeMethodsSupported: string[];
}

interface PendingMcpOAuthFlow {
  flowId: string;
  serverId: string;
  serverName: string;
  resourceUrl: string;
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint?: string;
  clientId: string;
  clientSecret?: string;
  redirectUri: string;
  loopbackPort: number | null;
  state: string;
  codeVerifier: string;
  scope?: string;
  authUrl: string;
  status: McpOAuthFlowState["status"];
  error: string | null;
  createdAt: string;
  expiresAt: string;
}

export type McpOAuthHttpFetch = (
  url: string,
  options: {
    method: "GET" | "POST";
    headers: Record<string, string>;
    body?: string;
    signal: AbortSignal;
  },
) => Promise<Response>;

export interface McpOAuthManagerOptions {
  httpFetch?: McpOAuthHttpFetch;
  onTokenChanged?: (serverId: string) => void;
}

function oauthVaultKey(serverId: string): string {
  return `${OAUTH_VAULT_PREFIX}${serverId}`;
}

function base64UrlEncode(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function createPkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = base64UrlEncode(randomBytes(32));
  const codeChallenge = base64UrlEncode(createHash("sha256").update(codeVerifier).digest());
  return { codeVerifier, codeChallenge };
}

export async function allocateLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (!addr || typeof addr === "string") {
        srv.close(() => reject(new Error("Failed to allocate loopback OAuth port")));
        return;
      }
      const { port } = addr;
      srv.close((closeErr) => {
        if (closeErr) {
          reject(closeErr);
          return;
        }
        resolve(port);
      });
    });
  });
}

export function extractResourceMetadataUrlFromWwwAuth(headerValue: string | null): string | null {
  if (!headerValue) return null;
  const quoted = headerValue.match(/resource_metadata\s*=\s*"([^"]+)"/i);
  if (quoted?.[1]) return quoted[1].trim();
  const unquoted = headerValue.match(/resource_metadata\s*=\s*([^\s,;]+)/i);
  if (unquoted?.[1]) return unquoted[1].trim();
  return null;
}

function normalizeResourceUrl(rawUrl: string): string {
  const parsed = new URL(validateHttpMcpUrl(rawUrl));
  parsed.hash = "";
  return parsed.toString();
}

function buildProtectedResourceWellKnownUrls(resourceUrl: string, hintedUrl: string | null): string[] {
  const parsed = new URL(resourceUrl);
  const pathSuffix = parsed.pathname === "/" ? "" : parsed.pathname.replace(/\/+$/, "");
  const candidates = [
    ...(hintedUrl ? [hintedUrl] : []),
    `${parsed.origin}/.well-known/oauth-protected-resource${pathSuffix}`,
    `${parsed.origin}/.well-known/oauth-protected-resource`,
  ];
  return Array.from(new Set(candidates));
}

function buildAuthServerWellKnownUrls(issuerOrResourceUrl: string): string[] {
  const parsed = new URL(issuerOrResourceUrl);
  const cleanPath = parsed.pathname === "/" ? "" : parsed.pathname.replace(/\/+$/, "");
  const candidates: string[] = [];
  if (cleanPath) {
    candidates.push(
      `${parsed.origin}/.well-known/oauth-authorization-server${cleanPath}`,
      `${parsed.origin}/.well-known/openid-configuration${cleanPath}`,
      `${parsed.origin}${cleanPath}/.well-known/openid-configuration`,
    );
  }
  candidates.push(
    `${parsed.origin}/.well-known/oauth-authorization-server`,
    `${parsed.origin}/.well-known/openid-configuration`,
  );
  return Array.from(new Set(candidates));
}

function toFlowState(flow: PendingMcpOAuthFlow): McpOAuthFlowState {
  return {
    flowId: flow.flowId,
    serverId: flow.serverId,
    serverName: flow.serverName,
    resourceUrl: flow.resourceUrl,
    authUrl: flow.authUrl,
    redirectUri: flow.redirectUri,
    loopbackPort: flow.loopbackPort,
    status: flow.status,
    error: flow.error,
    createdAt: flow.createdAt,
    expiresAt: flow.expiresAt,
  };
}

function readJwtDisplayLabel(accessToken: string): string | null {
  try {
    const parts = accessToken.split(".");
    if (parts.length < 2 || !parts[1]) return null;
    const padded = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const decoded = JSON.parse(Buffer.from(padded, "base64").toString("utf8")) as Record<string, unknown>;
    const candidate = decoded.email ?? decoded.preferred_username ?? decoded.name ?? decoded.sub;
    if (typeof candidate === "string" && candidate.trim().length > 0) {
      return candidate.trim().slice(0, 120);
    }
  } catch {
    // Non-JWT opaque tokens are expected for many OAuth providers.
  }
  return null;
}

export class McpOAuthManager {
  private readonly flows = new Map<string, PendingMcpOAuthFlow>();
  private readonly refreshInFlight = new Map<string, Promise<string | null>>();
  private readonly generation = new Map<string, number>();
  private readonly httpFetch: McpOAuthHttpFetch;
  private readonly onTokenChanged?: (serverId: string) => void;

  constructor(
    private readonly db: SapBotDatabase,
    options?: McpOAuthManagerOptions,
  ) {
    this.httpFetch =
      options?.httpFetch ??
      ((url, opts) =>
        safeHttpMcpRequest(url, {
          method: opts.method,
          headers: opts.headers,
          body: opts.body,
          signal: opts.signal,
        }));
    this.onTokenChanged = options?.onTokenChanged;
  }

  private pruneExpiredFlows(): void {
    const now = Date.now();
    for (const [id, flow] of this.flows.entries()) {
      const expiresMs = Date.parse(flow.expiresAt);
      if (!Number.isNaN(expiresMs) && expiresMs + 5 * 60_000 < now) {
        this.flows.delete(id);
      }
    }
  }

  private async fetchJson<T>(
    url: string,
    init?: { method?: "GET" | "POST"; headers?: Record<string, string>; body?: string },
  ): Promise<{ ok: boolean; status: number; json: T | null; text: string }> {
    const res = await this.httpFetch(url, {
      method: init?.method ?? "GET",
      headers: {
        Accept: "application/json",
        ...(init?.headers ?? {}),
      },
      body: init?.body,
      signal: AbortSignal.timeout(OAUTH_HTTP_TIMEOUT_MS),
    });
    const text = await res.text().catch(() => "");
    let json: T | null = null;
    try {
      json = text ? (JSON.parse(text) as T) : null;
    } catch {
      json = null;
    }
    return { ok: res.ok, status: res.status, json, text };
  }

  async discoverOAuthMetadata(rawServerUrl: string): Promise<DiscoveredMcpOAuthMetadata> {
    const resourceUrl = normalizeResourceUrl(rawServerUrl);
    let wwwAuthHint: string | null = null;

    // 1. Probe target MCP endpoint to inspect WWW-Authenticate header (RFC 9728)
    try {
      const probeRes = await this.httpFetch(resourceUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-06-18",
            capabilities: {},
            clientInfo: { name: "SapBot", version: "0.12.0" },
          },
        }),
        signal: AbortSignal.timeout(8_000),
      });
      wwwAuthHint = extractResourceMetadataUrlFromWwwAuth(probeRes.headers.get("www-authenticate"));
      await probeRes.body?.cancel().catch(() => {});
    } catch {
      // Proceed to standard well-known discovery even if probe fails.
    }

    // 2. Discover Protected Resource Metadata (RFC 9728)
    let authServerIssuer = new URL(resourceUrl).origin;
    let canonicalResourceUrl = resourceUrl;
    let prmScopes: string[] = [];
    for (const candidate of buildProtectedResourceWellKnownUrls(resourceUrl, wwwAuthHint)) {
      try {
        validateHttpMcpUrl(candidate);
        const res = await this.fetchJson<{
          authorization_servers?: unknown;
          scopes_supported?: unknown;
          resource?: unknown;
        }>(candidate);
        if (res.ok && res.json) {
          if (typeof res.json.resource === "string" && res.json.resource.trim().length > 0) {
            try {
              canonicalResourceUrl = validateHttpMcpUrl(res.json.resource.trim());
            } catch {
              // Keep original resourceUrl if PRM resource is not an http(s) URL
            }
          }
          if (Array.isArray(res.json.authorization_servers)) {
            const first = res.json.authorization_servers.find(
              (item): item is string => typeof item === "string" && item.trim().length > 0,
            );
            if (first) {
              authServerIssuer = first.trim();
            }
          }
          if (Array.isArray(res.json.scopes_supported)) {
            prmScopes = res.json.scopes_supported.filter(
              (item): item is string => typeof item === "string" && item.trim().length > 0,
            );
          }
          break;
        }
      } catch {
        // Try next candidate
      }
    }

    // 3. Discover Authorization Server Metadata (RFC 8414 / OpenID Connect)
    for (const candidate of buildAuthServerWellKnownUrls(authServerIssuer)) {
      try {
        validateHttpMcpUrl(candidate);
        const res = await this.fetchJson<{
          issuer?: unknown;
          authorization_endpoint?: unknown;
          token_endpoint?: unknown;
          registration_endpoint?: unknown;
          scopes_supported?: unknown;
          code_challenge_methods_supported?: unknown;
        }>(candidate);
        if (
          res.ok &&
          res.json &&
          typeof res.json.authorization_endpoint === "string" &&
          typeof res.json.token_endpoint === "string"
        ) {
          const codeChallengeMethodsSupported = Array.isArray(res.json.code_challenge_methods_supported)
            ? res.json.code_challenge_methods_supported.filter(
                (item): item is string => typeof item === "string",
              )
            : ["S256"];
          const serverScopesSupported = Array.isArray(res.json.scopes_supported)
            ? res.json.scopes_supported.filter(
                (item): item is string => typeof item === "string" && item.trim().length > 0,
              )
            : [];
          return {
            resourceUrl: canonicalResourceUrl,
            issuer:
              typeof res.json.issuer === "string" && res.json.issuer.trim().length > 0
                ? res.json.issuer.trim()
                : authServerIssuer,
            authorizationEndpoint: validateHttpMcpUrl(res.json.authorization_endpoint),
            tokenEndpoint: validateHttpMcpUrl(res.json.token_endpoint),
            registrationEndpoint:
              typeof res.json.registration_endpoint === "string" &&
              res.json.registration_endpoint.trim().length > 0
                ? validateHttpMcpUrl(res.json.registration_endpoint)
                : undefined,
            scopesSupported: prmScopes.length > 0 ? prmScopes : serverScopesSupported,
            codeChallengeMethodsSupported,
          };
        }
      } catch {
        // Try next well-known URL
      }
    }

    throw new Error(
      `OAuth discovery failed for "${resourceUrl}". Server does not advertise RFC 9728 / RFC 8414 OAuth 2.1 metadata.`,
    );
  }

  private async registerClient(
    metadata: DiscoveredMcpOAuthMetadata,
    redirectUri: string,
    clientName: string,
    existingRecord: StoredMcpOAuthRecord | null,
  ): Promise<{ clientId: string; clientSecret?: string }> {
    if (
      existingRecord?.clientId &&
      existingRecord.issuer === metadata.issuer &&
      existingRecord.redirectUri === redirectUri
    ) {
      return {
        clientId: existingRecord.clientId,
        clientSecret: existingRecord.clientSecret,
      };
    }

    if (!metadata.registrationEndpoint) {
      throw new Error(
        `OAuth server "${metadata.issuer}" does not expose a Dynamic Client Registration (RFC 7591) endpoint. Configure Bearer token/header manually in Advanced Settings.`,
      );
    }

    const basePayload = {
      client_name: clientName,
      redirect_uris: [redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    };

    let res = await this.fetchJson<{
      client_id?: unknown;
      client_secret?: unknown;
      error?: unknown;
      error_description?: unknown;
    }>(metadata.registrationEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...basePayload,
        token_endpoint_auth_method: "none",
      }),
    });

    if (!res.ok || typeof res.json?.client_id !== "string") {
      // Some providers reject explicit token_endpoint_auth_method="none" and expect default client_secret_post.
      res = await this.fetchJson(metadata.registrationEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(basePayload),
      });
    }

    if (!res.ok || typeof res.json?.client_id !== "string" || !res.json.client_id.trim()) {
      const detail =
        (typeof res.json?.error_description === "string" && res.json.error_description) ||
        (typeof res.json?.error === "string" && res.json.error) ||
        res.text.slice(0, 200);
      throw new Error(
        `OAuth Dynamic Client Registration failed (${res.status})${detail ? `: ${detail}` : ""}`,
      );
    }

    return {
      clientId: res.json.client_id.trim(),
      clientSecret:
        typeof res.json.client_secret === "string" && res.json.client_secret.trim().length > 0
          ? res.json.client_secret.trim()
          : undefined,
    };
  }

  async startFlow(params: {
    server: McpServer;
    redirectUri?: string;
    clientName?: string;
  }): Promise<McpOAuthFlowState> {
    this.pruneExpiredFlows();
    if (params.server.transport !== "http" || !params.server.url) {
      throw new Error("Browser OAuth requires a remote HTTP MCP server with a valid URL.");
    }

    const metadata = await this.discoverOAuthMetadata(params.server.url);
    let redirectUri = params.redirectUri?.trim();
    let loopbackPort: number | null = null;
    if (!redirectUri) {
      loopbackPort = await allocateLoopbackPort();
      redirectUri = `http://127.0.0.1:${loopbackPort}/oauth/callback`;
    }

    const existing = this.getStoredRecord(params.server.id);
    const { clientId, clientSecret } = await this.registerClient(
      metadata,
      redirectUri,
      params.clientName?.trim() || "SapBot MCP Client",
      existing,
    );

    const { codeVerifier, codeChallenge } = createPkcePair();
    const state = base64UrlEncode(randomBytes(24));
    const flowId = randomUUID();
    const createdAtMs = Date.now();
    const createdAt = new Date(createdAtMs).toISOString();
    const expiresAt = new Date(createdAtMs + FLOW_TTL_MS).toISOString();
    const scope = selectMcpOAuthScopes(metadata.scopesSupported, existing?.scope);

    const authUrlObj = new URL(metadata.authorizationEndpoint);
    authUrlObj.searchParams.set("response_type", "code");
    authUrlObj.searchParams.set("client_id", clientId);
    authUrlObj.searchParams.set("redirect_uri", redirectUri);
    authUrlObj.searchParams.set("state", state);
    authUrlObj.searchParams.set("code_challenge", codeChallenge);
    authUrlObj.searchParams.set("code_challenge_method", "S256");
    authUrlObj.searchParams.set("resource", metadata.resourceUrl);
    if (scope) {
      authUrlObj.searchParams.set("scope", scope);
    }

    const flow: PendingMcpOAuthFlow = {
      flowId,
      serverId: params.server.id,
      serverName: params.server.name,
      resourceUrl: metadata.resourceUrl,
      issuer: metadata.issuer,
      authorizationEndpoint: metadata.authorizationEndpoint,
      tokenEndpoint: metadata.tokenEndpoint,
      registrationEndpoint: metadata.registrationEndpoint,
      clientId,
      clientSecret,
      redirectUri,
      loopbackPort,
      state,
      codeVerifier,
      scope,
      authUrl: authUrlObj.toString(),
      status: "pending",
      error: null,
      createdAt,
      expiresAt,
    };

    this.flows.set(flowId, flow);
    return toFlowState(flow);
  }

  getFlowState(flowId: string): McpOAuthFlowState | null {
    this.pruneExpiredFlows();
    const flow = this.flows.get(flowId);
    return flow ? toFlowState(flow) : null;
  }

  cancelFlow(flowId: string): McpOAuthFlowState | null {
    const flow = this.flows.get(flowId);
    if (!flow) return null;
    if (flow.status === "pending") {
      flow.status = "cancelled";
      flow.error = "OAuth sign-in cancelled.";
    }
    return toFlowState(flow);
  }

  async completeFlow(input: CompleteMcpOAuthInput): Promise<McpOAuthFlowState> {
    this.pruneExpiredFlows();

    let code = input.code?.trim();
    let state = input.state?.trim();
    let error = input.error?.trim();
    let errorDescription = input.errorDescription?.trim();

    if (input.callbackUrl?.trim()) {
      const parsed = new URL(input.callbackUrl.trim());
      code = parsed.searchParams.get("code")?.trim() || code;
      state = parsed.searchParams.get("state")?.trim() || state;
      error = parsed.searchParams.get("error")?.trim() || error;
      errorDescription = parsed.searchParams.get("error_description")?.trim() || errorDescription;
    }

    let flow: PendingMcpOAuthFlow | undefined;
    if (input.flowId?.trim()) {
      flow = this.flows.get(input.flowId.trim());
    }
    if (!flow && state) {
      flow = Array.from(this.flows.values()).find((item) => item.state === state);
    }
    if (!flow) {
      throw new Error("MCP OAuth session expired or was not found. Please start sign-in again.");
    }
    if (flow.status === "completed") {
      return toFlowState(flow);
    }
    if (Date.parse(flow.expiresAt) < Date.now()) {
      flow.status = "failed";
      flow.error = "OAuth login timed out after 15 minutes.";
      throw new Error(flow.error);
    }
    if (state && state !== flow.state) {
      flow.status = "failed";
      flow.error = "OAuth state mismatch (CSRF check failed).";
      throw new Error(flow.error);
    }
    if (error) {
      flow.status = "failed";
      flow.error = errorDescription ? `${error}: ${errorDescription}` : error;
      throw new Error(flow.error);
    }
    if (!code) {
      flow.status = "failed";
      flow.error = "Authorization callback did not include an authorization code.";
      throw new Error(flow.error);
    }

    const tokenForm = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: flow.redirectUri,
      client_id: flow.clientId,
      code_verifier: flow.codeVerifier,
      resource: flow.resourceUrl,
    });
    if (flow.clientSecret) {
      tokenForm.set("client_secret", flow.clientSecret);
    }

    const tokenRes = await this.fetchJson<{
      access_token?: unknown;
      refresh_token?: unknown;
      token_type?: unknown;
      expires_in?: unknown;
      scope?: unknown;
      error?: unknown;
      error_description?: unknown;
    }>(flow.tokenEndpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: tokenForm.toString(),
    });

    if (!tokenRes.ok || typeof tokenRes.json?.access_token !== "string" || !tokenRes.json.access_token) {
      const detail =
        (typeof tokenRes.json?.error_description === "string" && tokenRes.json.error_description) ||
        (typeof tokenRes.json?.error === "string" && tokenRes.json.error) ||
        tokenRes.text.slice(0, 200);
      flow.status = "failed";
      flow.error = `OAuth token exchange failed (${tokenRes.status})${detail ? `: ${detail}` : ""}`;
      throw new Error(flow.error);
    }

    const rawExpiresIn = tokenRes.json.expires_in;
    const parsedExpiresIn =
      typeof rawExpiresIn === "number"
        ? rawExpiresIn
        : typeof rawExpiresIn === "string" && rawExpiresIn.trim().length > 0
          ? Number(rawExpiresIn.trim())
          : Number.NaN;
    const expiresInSec =
      Number.isFinite(parsedExpiresIn) && parsedExpiresIn > 0 ? parsedExpiresIn : undefined;
    const accessToken = tokenRes.json.access_token;
    const record: StoredMcpOAuthRecord = {
      serverId: flow.serverId,
      resourceUrl: flow.resourceUrl,
      issuer: flow.issuer,
      authorizationEndpoint: flow.authorizationEndpoint,
      tokenEndpoint: flow.tokenEndpoint,
      registrationEndpoint: flow.registrationEndpoint,
      clientId: flow.clientId,
      clientSecret: flow.clientSecret,
      redirectUri: flow.redirectUri,
      accessToken,
      refreshToken:
        typeof tokenRes.json.refresh_token === "string" && tokenRes.json.refresh_token.trim()
          ? tokenRes.json.refresh_token.trim()
          : undefined,
      tokenType:
        typeof tokenRes.json.token_type === "string" && tokenRes.json.token_type.trim()
          ? tokenRes.json.token_type.trim()
          : "Bearer",
      scope:
        typeof tokenRes.json.scope === "string" && tokenRes.json.scope.trim()
          ? tokenRes.json.scope.trim()
          : flow.scope,
      expiresAt: expiresInSec ? new Date(Date.now() + expiresInSec * 1000).toISOString() : null,
      accountLabel: readJwtDisplayLabel(accessToken),
      updatedAt: new Date().toISOString(),
    };

    this.db.saveConnectorConfig(oauthVaultKey(flow.serverId), record as unknown as Record<string, unknown>);
    flow.status = "completed";
    flow.error = null;
    this.onTokenChanged?.(flow.serverId);
    return toFlowState(flow);
  }

  getStoredRecord(serverId: string): StoredMcpOAuthRecord | null {
    const raw = this.db.getConnectorConfig<Record<string, unknown>>(oauthVaultKey(serverId));
    if (!raw || typeof raw.accessToken !== "string" || !raw.accessToken) {
      return null;
    }
    return raw as unknown as StoredMcpOAuthRecord;
  }

  async getAccessToken(serverId: string, options?: { forceRefresh?: boolean }): Promise<string | null> {
    const record = this.getStoredRecord(serverId);
    if (!record) return null;

    const expiresMs = record.expiresAt ? Date.parse(record.expiresAt) : Number.NaN;
    const isNearExpiry = !Number.isNaN(expiresMs) && expiresMs - Date.now() <= REFRESH_SAFETY_MARGIN_MS;

    if (!options?.forceRefresh && !isNearExpiry) {
      registerRuntimeSecretValues([record.accessToken, record.refreshToken, record.clientSecret]);
      return record.accessToken;
    }

    const refreshToken = record.refreshToken;
    if (!refreshToken || !record.tokenEndpoint) {
      return isNearExpiry || options?.forceRefresh ? null : record.accessToken;
    }

    const existingPromise = this.refreshInFlight.get(serverId);
    if (existingPromise) {
      return existingPromise;
    }

    const generation = this.generation.get(serverId) ?? 0;
    const refreshPromise = (async (): Promise<string | null> => {
      try {
        const latest = this.getStoredRecord(serverId) ?? record;
        const form = new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: latest.refreshToken ?? refreshToken,
          client_id: latest.clientId,
          resource: latest.resourceUrl,
        });
        if (latest.clientSecret) {
          form.set("client_secret", latest.clientSecret);
        }
        const res = await this.fetchJson<{
          access_token?: unknown;
          refresh_token?: unknown;
          expires_in?: unknown;
          scope?: unknown;
        }>(latest.tokenEndpoint, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: form.toString(),
        });
        if (!res.ok || typeof res.json?.access_token !== "string" || !res.json.access_token) {
          const errorCode =
            res.json && typeof res.json === "object" && "error" in res.json
              ? String((res.json as { error?: unknown }).error ?? "")
              : "";
          const terminal =
            errorCode === "invalid_grant" ||
            errorCode === "invalid_client" ||
            errorCode === "unauthorized_client" ||
            res.status === 400 ||
            res.status === 401;
          if (terminal && (this.generation.get(serverId) ?? 0) === generation) {
            this.db.saveConnectorConfig(oauthVaultKey(serverId), {
              ...latest,
              lastAuthError: errorCode || `HTTP ${res.status}`,
              updatedAt: new Date().toISOString(),
            } as unknown as Record<string, unknown>);
          }
          return null;
        }
        if ((this.generation.get(serverId) ?? 0) !== generation) {
          return null;
        }
        const expiresInRaw = res.json.expires_in;
        const expiresInSec =
          typeof expiresInRaw === "number" && Number.isFinite(expiresInRaw)
            ? expiresInRaw
            : typeof expiresInRaw === "string" && Number.isFinite(Number(expiresInRaw))
              ? Number(expiresInRaw)
              : undefined;
        const freshToken = res.json.access_token;
        const current = this.getStoredRecord(serverId) ?? latest;
        const updated: StoredMcpOAuthRecord = {
          ...current,
          accessToken: freshToken,
          refreshToken:
            typeof res.json.refresh_token === "string" && res.json.refresh_token.trim()
              ? res.json.refresh_token.trim()
              : current.refreshToken,
          scope:
            typeof res.json.scope === "string" && res.json.scope.trim()
              ? res.json.scope.trim()
              : current.scope,
          lastAuthError: undefined,
          expiresAt: expiresInSec ? new Date(Date.now() + expiresInSec * 1000).toISOString() : null,
          accountLabel: readJwtDisplayLabel(freshToken) ?? record.accountLabel,
          updatedAt: new Date().toISOString(),
        };
        this.db.saveConnectorConfig(oauthVaultKey(serverId), updated as unknown as Record<string, unknown>);
        this.onTokenChanged?.(serverId);
        registerRuntimeSecretValues([freshToken, updated.refreshToken, updated.clientSecret]);
        return freshToken;
      } catch {
        return isNearExpiry ? null : record.accessToken;
      } finally {
        this.refreshInFlight.delete(serverId);
      }
    })();

    this.refreshInFlight.set(serverId, refreshPromise);
    return refreshPromise;
  }

  disconnectServer(serverId: string): boolean {
    this.generation.set(serverId, (this.generation.get(serverId) ?? 0) + 1);
    this.refreshInFlight.delete(serverId);
    const deleted = this.db.deleteConnectorConfig(oauthVaultKey(serverId));
    this.onTokenChanged?.(serverId);
    return deleted;
  }

  annotateServer(server: McpServer): McpServer {
    const oauthRecord = this.getStoredRecord(server.id);
    if (oauthRecord) {
      const expired =
        Boolean(oauthRecord.lastAuthError) ||
        (oauthRecord.expiresAt
          ? Date.parse(oauthRecord.expiresAt) <= Date.now() && !oauthRecord.refreshToken
          : false);
      return {
        ...server,
        authMode: "oauth",
        oauthConnected: !expired,
        oauthExpiresAt: oauthRecord.expiresAt,
        oauthScope: oauthRecord.scope ?? null,
        oauthAccountLabel: oauthRecord.accountLabel,
      };
    }

    const hasExplicitTokenHeader = Object.entries(server.headers ?? {}).some(
      ([k, v]) =>
        (k.toLowerCase() === "authorization" ||
          k.toLowerCase().includes("token") ||
          k.toLowerCase().includes("key")) &&
        v.trim().length > 0,
    );
    const hasExplicitTokenEnv = Object.entries(server.env ?? {}).some(([, v]) => v.trim().length > 0);
    let githubHost = "";
    try {
      githubHost = server.url ? new URL(server.url).hostname.toLowerCase() : "";
    } catch {
      githubHost = "";
    }
    const isGitHubConnectorOnly =
      githubHost === "api.githubcopilot.com" ||
      server.args.some(
        (arg) => arg.includes("@modelcontextprotocol/server-github") || arg.includes("github-mcp-server"),
      ) ||
      (server.command ?? "").includes("@modelcontextprotocol/server-github") ||
      (server.command ?? "").includes("github-mcp-server");

    if (hasExplicitTokenHeader || hasExplicitTokenEnv) {
      return {
        ...server,
        authMode: "token",
        oauthConnected: false,
        oauthExpiresAt: null,
        oauthScope: null,
        oauthAccountLabel: null,
      };
    }

    if (isGitHubConnectorOnly) {
      return {
        ...server,
        authMode: "connector",
        oauthConnected: false,
        oauthExpiresAt: null,
        oauthScope: null,
        oauthAccountLabel: null,
      };
    }

    return {
      ...server,
      authMode: server.transport === "http" ? "oauth" : "none",
      oauthConnected: false,
      oauthExpiresAt: null,
      oauthScope: null,
      oauthAccountLabel: null,
    };
  }
}
