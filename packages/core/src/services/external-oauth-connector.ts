import { randomBytes, randomUUID } from "node:crypto";
import type { ConnectorOAuthFlowStatus } from "@sapbot/contracts";
import { allocateLoopbackPort, createPkcePair } from "../mcp/mcp-oauth.js";
import type { SapBotDatabase } from "../storage/database.js";
import { registerRuntimeSecretValues } from "../tools/secret-redaction.js";

export type ExternalOAuthConnectorId = "google_workspace" | "linkedin";

export interface OAuthConnectorProviderSpec {
  connectorId: ExternalOAuthConnectorId;
  storageKey: string;
  authorizeEndpoint: string;
  tokenEndpoint: string;
  defaultScopes: readonly string[];
  /** Fixed loopback port when exact registered redirect URI matching is recommended (e.g. LinkedIn). */
  preferredLoopbackPort?: number;
  supportsPkce: boolean;
  extraAuthorizeParams?: Record<string, string>;
}

export interface StoredExternalOAuthRecord extends Record<string, unknown> {
  clientId: string;
  clientSecret?: string;
  redirectUri?: string;
  scopes: string[];
  accessToken?: string;
  refreshToken?: string;
  tokenType?: string;
  expiresAtMs?: number;
  accountId?: string;
  accountEmail?: string;
  accountName?: string;
  lastAuthError?: string;
  updatedAt: string;
}

interface PendingOAuthFlow {
  flowId: string;
  spec: OAuthConnectorProviderSpec;
  state: string;
  codeVerifier?: string;
  redirectUri: string;
  loopbackPort: number | null;
  scopes: string[];
  authUrl: string;
  status: ConnectorOAuthFlowStatus["status"];
  error: string | null;
  updatedAt: string;
  createdAtMs: number;
}

const FLOW_TTL_MS = 10 * 60_000;
const REFRESH_SAFETY_MS = 60_000;
export const DEFAULT_LINKEDIN_LOOPBACK_PORT = 43821;

function parseOAuthExpiresInSeconds(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return undefined;
}

function parseCallbackInput(callbackUrlOrCode: string): { code: string; state?: string; error?: string } {
  const trimmed = callbackUrlOrCode.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    const parsed = new URL(trimmed);
    const error = parsed.searchParams.get("error_description") ?? parsed.searchParams.get("error");
    if (error) {
      return { code: "", error };
    }
    const code = parsed.searchParams.get("code")?.trim() ?? "";
    const state = parsed.searchParams.get("state")?.trim() ?? undefined;
    if (!code) {
      throw new Error("Callback URL does not contain an authorization code.");
    }
    return { code, state };
  }
  return { code: trimmed };
}

export function maskClientId(clientId?: string | null): string | null {
  const trimmed = clientId?.trim();
  if (!trimmed) return null;
  if (trimmed.length <= 12) return `${trimmed.slice(0, 4)}…`;
  return `${trimmed.slice(0, 8)}…${trimmed.slice(-6)}`;
}

/**
 * Shared OAuth 2.0 manager (PKCE, state CSRF checks, loopback/public callbacks,
 * encrypted storage in `connector_credentials`, secret redaction, and token refresh)
 * for external connectors such as Google Workspace and LinkedIn.
 */
export class ExternalOAuthConnectorManager {
  readonly #flowsById = new Map<string, PendingOAuthFlow>();
  readonly #flowIdByState = new Map<string, string>();
  readonly #refreshInFlight = new Map<ExternalOAuthConnectorId, Promise<string>>();
  readonly #generation = new Map<ExternalOAuthConnectorId, number>();

  constructor(private readonly db: SapBotDatabase) {}

  getStoredRecord(spec: OAuthConnectorProviderSpec): StoredExternalOAuthRecord | null {
    const stored = this.db.getConnectorConfig<StoredExternalOAuthRecord>(spec.storageKey);
    if (!stored || typeof stored.clientId !== "string") return null;
    registerRuntimeSecretValues([stored.clientSecret, stored.accessToken, stored.refreshToken]);
    return stored;
  }

  saveConfig(
    spec: OAuthConnectorProviderSpec,
    input: {
      clientId: string;
      clientSecret?: string;
      redirectUri?: string;
      scopes?: string[];
    },
  ): StoredExternalOAuthRecord {
    const existing = this.getStoredRecord(spec);
    const clientSecret =
      input.clientSecret !== undefined && input.clientSecret.trim() !== ""
        ? input.clientSecret.trim()
        : existing?.clientSecret;
    const next: StoredExternalOAuthRecord = {
      ...(existing ?? {}),
      clientId: input.clientId.trim(),
      clientSecret,
      redirectUri: input.redirectUri?.trim() || existing?.redirectUri,
      scopes:
        input.scopes && input.scopes.length > 0
          ? input.scopes
          : existing?.scopes && existing.scopes.length > 0
            ? existing.scopes
            : [...spec.defaultScopes],
      updatedAt: new Date().toISOString(),
    };
    registerRuntimeSecretValues([next.clientSecret, next.accessToken, next.refreshToken]);
    this.db.saveConnectorConfig(spec.storageKey, next);
    return next;
  }

  disconnect(spec: OAuthConnectorProviderSpec, clearClientConfig = false): void {
    this.#generation.set(spec.connectorId, (this.#generation.get(spec.connectorId) ?? 0) + 1);
    this.#refreshInFlight.delete(spec.connectorId);
    const existing = this.getStoredRecord(spec);
    if (!existing) return;
    if (clearClientConfig) {
      this.db.deleteConnectorConfig(spec.storageKey);
      return;
    }
    const stripped: StoredExternalOAuthRecord = {
      clientId: existing.clientId,
      clientSecret: existing.clientSecret,
      redirectUri: existing.redirectUri,
      scopes: existing.scopes,
      updatedAt: new Date().toISOString(),
    };
    this.db.saveConnectorConfig(spec.storageKey, stripped);
  }

  async resolveDefaultRedirectUri(spec: OAuthConnectorProviderSpec): Promise<string> {
    const stored = this.getStoredRecord(spec);
    if (stored?.redirectUri?.trim()) return stored.redirectUri.trim();
    const port = spec.preferredLoopbackPort ?? 43820;
    return `http://127.0.0.1:${port}/oauth/callback`;
  }

  async startOAuthFlow(
    spec: OAuthConnectorProviderSpec,
    options?: {
      redirectUri?: string;
      fallbackRedirectUri?: string;
      scopes?: string[];
    },
  ): Promise<ConnectorOAuthFlowStatus> {
    this.#pruneExpiredFlows();
    const stored = this.getStoredRecord(spec);
    if (!stored?.clientId) {
      throw new Error(`Configure Client ID for ${spec.connectorId} before starting OAuth2.`);
    }

    let redirectUri =
      options?.redirectUri?.trim() ||
      stored.redirectUri?.trim() ||
      options?.fallbackRedirectUri?.trim() ||
      "";
    let loopbackPort: number | null = null;
    if (!redirectUri) {
      loopbackPort = spec.preferredLoopbackPort ?? (await allocateLoopbackPort());
      redirectUri = `http://127.0.0.1:${loopbackPort}/oauth/callback`;
    } else {
      try {
        const u = new URL(redirectUri);
        if ((u.hostname === "127.0.0.1" || u.hostname === "localhost") && u.port) {
          loopbackPort = Number(u.port) || null;
        }
      } catch {
        throw new Error(`Invalid OAuth redirectUri: ${redirectUri}`);
      }
    }

    const scopes =
      options?.scopes && options.scopes.length > 0
        ? options.scopes
        : stored.scopes.length > 0
          ? stored.scopes
          : [...spec.defaultScopes];
    const state = randomBytes(24).toString("hex");
    const pkce = spec.supportsPkce ? createPkcePair() : null;

    const authUrl = new URL(spec.authorizeEndpoint);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("client_id", stored.clientId);
    authUrl.searchParams.set("redirect_uri", redirectUri);
    authUrl.searchParams.set("scope", scopes.join(" "));
    authUrl.searchParams.set("state", state);
    if (pkce) {
      authUrl.searchParams.set("code_challenge", pkce.codeChallenge);
      authUrl.searchParams.set("code_challenge_method", "S256");
    }
    if (spec.extraAuthorizeParams) {
      const requestedNarrowerScopes = Boolean(
        options?.scopes && options.scopes.length > 0 && options.scopes.length < spec.defaultScopes.length,
      );
      for (const [k, v] of Object.entries(spec.extraAuthorizeParams)) {
        if (k === "include_granted_scopes" && requestedNarrowerScopes) {
          authUrl.searchParams.set(k, "false");
          continue;
        }
        authUrl.searchParams.set(k, v);
      }
    }

    const flowId = randomUUID();
    const nowIso = new Date().toISOString();
    const flow: PendingOAuthFlow = {
      flowId,
      spec,
      state,
      codeVerifier: pkce?.codeVerifier,
      redirectUri,
      loopbackPort,
      scopes,
      authUrl: authUrl.toString(),
      status: "pending",
      error: null,
      updatedAt: nowIso,
      createdAtMs: Date.now(),
    };
    this.#flowsById.set(flowId, flow);
    this.#flowIdByState.set(state, flowId);
    return this.#toPublicFlowStatus(flow);
  }

  getFlowStatus(flowId: string): ConnectorOAuthFlowStatus | null {
    this.#pruneExpiredFlows();
    const flow = this.#flowsById.get(flowId);
    return flow ? this.#toPublicFlowStatus(flow) : null;
  }

  cancelFlow(flowId: string): boolean {
    const flow = this.#flowsById.get(flowId);
    if (!flow) return false;
    flow.status = "cancelled";
    flow.error = "OAuth flow cancelled by user.";
    flow.updatedAt = new Date().toISOString();
    this.#flowIdByState.delete(flow.state);
    return true;
  }

  async completeFlowByState(callbackUrl: string): Promise<ConnectorOAuthFlowStatus> {
    const parsedUrl = new URL(callbackUrl);
    const state = parsedUrl.searchParams.get("state")?.trim() ?? "";
    const flowId = this.#flowIdByState.get(state);
    if (!flowId) {
      throw new Error("Unknown or expired connector OAuth state.");
    }
    return this.completeFlow(flowId, callbackUrl);
  }

  async completeFlow(flowId: string, callbackUrlOrCode: string): Promise<ConnectorOAuthFlowStatus> {
    this.#pruneExpiredFlows();
    const flow = this.#flowsById.get(flowId);
    if (!flow) {
      throw new Error("Connector OAuth flow not found or expired.");
    }
    if (flow.status === "completed") {
      return this.#toPublicFlowStatus(flow);
    }

    try {
      const parsed = parseCallbackInput(callbackUrlOrCode);
      if (parsed.error) {
        throw new Error(`OAuth authorization failed: ${parsed.error}`);
      }
      if (parsed.state && parsed.state !== flow.state) {
        throw new Error("OAuth state mismatch (possible CSRF rejection).");
      }

      const stored = this.getStoredRecord(flow.spec);
      if (!stored?.clientId) {
        throw new Error("Connector OAuth client configuration was removed.");
      }

      const body = new URLSearchParams({
        grant_type: "authorization_code",
        code: parsed.code,
        redirect_uri: flow.redirectUri,
        client_id: stored.clientId,
      });
      if (stored.clientSecret) {
        body.set("client_secret", stored.clientSecret);
      }
      if (flow.codeVerifier) {
        body.set("code_verifier", flow.codeVerifier);
      }

      const tokenRes = await fetch(flow.spec.tokenEndpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: body.toString(),
        signal: AbortSignal.timeout(15_000),
      });
      const rawJson = (await tokenRes.json().catch(() => ({}))) as Record<string, unknown>;
      if (!tokenRes.ok || typeof rawJson.access_token !== "string") {
        const msg =
          (typeof rawJson.error_description === "string" && rawJson.error_description) ||
          (typeof rawJson.error === "string" && rawJson.error) ||
          `HTTP ${tokenRes.status}`;
        throw new Error(`Token exchange failed: ${msg}`);
      }

      const expiresInSec = parseOAuthExpiresInSeconds(rawJson.expires_in) ?? 3600;
      const scopeList =
        typeof rawJson.scope === "string" && rawJson.scope.trim()
          ? rawJson.scope
              .trim()
              .split(/[\s,]+/)
              .filter(Boolean)
          : flow.scopes;

      const updated: StoredExternalOAuthRecord = {
        ...stored,
        scopes: scopeList,
        accessToken: rawJson.access_token,
        refreshToken:
          typeof rawJson.refresh_token === "string" && rawJson.refresh_token.trim()
            ? rawJson.refresh_token.trim()
            : stored.refreshToken,
        tokenType: typeof rawJson.token_type === "string" ? rawJson.token_type : "Bearer",
        expiresAtMs: Date.now() + expiresInSec * 1000,
        accountId: undefined,
        accountEmail: undefined,
        accountName: undefined,
        lastAuthError: undefined,
        updatedAt: new Date().toISOString(),
      };
      registerRuntimeSecretValues([updated.clientSecret, updated.accessToken, updated.refreshToken]);
      this.db.saveConnectorConfig(flow.spec.storageKey, updated);

      flow.status = "completed";
      flow.error = null;
      flow.updatedAt = new Date().toISOString();
      this.#flowIdByState.delete(flow.state);
      return this.#toPublicFlowStatus(flow);
    } catch (err) {
      flow.status = "error";
      flow.error = err instanceof Error ? err.message : String(err);
      flow.updatedAt = new Date().toISOString();
      return this.#toPublicFlowStatus(flow);
    }
  }

  async getValidAccessToken(spec: OAuthConnectorProviderSpec, forceRefresh = false): Promise<string> {
    const stored = this.getStoredRecord(spec);
    if (!stored?.accessToken) {
      throw new Error(`${spec.connectorId} is not connected. Complete OAuth2 in Settings -> Connectors.`);
    }
    const needsRefresh =
      forceRefresh ||
      (typeof stored.expiresAtMs === "number" && Date.now() >= stored.expiresAtMs - REFRESH_SAFETY_MS);
    if (!needsRefresh) {
      return stored.accessToken;
    }
    if (!stored.refreshToken) {
      if (forceRefresh || (stored.expiresAtMs && Date.now() >= stored.expiresAtMs)) {
        throw new Error(
          `${spec.connectorId} access token expired and no refresh_token is available; reconnect OAuth2.`,
        );
      }
      return stored.accessToken;
    }

    const pending = this.#refreshInFlight.get(spec.connectorId);
    if (pending) return pending;

    const generation = this.#generation.get(spec.connectorId) ?? 0;
    const refreshPromise = (async () => {
      try {
        const latest = this.getStoredRecord(spec) ?? stored;
        const body = new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: latest.refreshToken ?? "",
          client_id: latest.clientId,
        });
        if (latest.clientSecret) {
          body.set("client_secret", latest.clientSecret);
        }
        const res = await fetch(spec.tokenEndpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Accept: "application/json",
          },
          body: body.toString(),
          signal: AbortSignal.timeout(15_000),
        });
        const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        if (!res.ok || typeof payload.access_token !== "string") {
          const msg =
            (typeof payload.error_description === "string" && payload.error_description) ||
            (typeof payload.error === "string" && payload.error) ||
            `HTTP ${res.status}`;
          const terminal =
            payload.error === "invalid_grant" ||
            payload.error === "invalid_client" ||
            payload.error === "unauthorized_client" ||
            res.status === 400 ||
            res.status === 401;
          if (terminal && (this.#generation.get(spec.connectorId) ?? 0) === generation) {
            this.db.saveConnectorConfig(spec.storageKey, {
              ...latest,
              lastAuthError: msg,
              updatedAt: new Date().toISOString(),
            });
          }
          throw new Error(`${spec.connectorId} token refresh failed: ${msg}`);
        }
        if ((this.#generation.get(spec.connectorId) ?? 0) !== generation) {
          throw new Error(`${spec.connectorId} was disconnected during token refresh.`);
        }
        const expiresInSec = parseOAuthExpiresInSeconds(payload.expires_in) ?? 3600;
        const current = this.getStoredRecord(spec) ?? latest;
        const next: StoredExternalOAuthRecord = {
          ...current,
          accessToken: payload.access_token,
          refreshToken:
            typeof payload.refresh_token === "string" && payload.refresh_token.trim()
              ? payload.refresh_token.trim()
              : current.refreshToken,
          expiresAtMs: Date.now() + expiresInSec * 1000,
          lastAuthError: undefined,
          updatedAt: new Date().toISOString(),
        };
        registerRuntimeSecretValues([next.clientSecret, next.accessToken, next.refreshToken]);
        this.db.saveConnectorConfig(spec.storageKey, next);
        return payload.access_token;
      } finally {
        this.#refreshInFlight.delete(spec.connectorId);
      }
    })();

    this.#refreshInFlight.set(spec.connectorId, refreshPromise);
    return refreshPromise;
  }

  async authorizedFetch(
    spec: OAuthConnectorProviderSpec,
    url: string,
    init?: RequestInit,
  ): Promise<Response> {
    let token = await this.getValidAccessToken(spec, false);
    const makeHeaders = (bearer: string) => {
      const headers = new Headers(init?.headers ?? {});
      headers.set("Authorization", `Bearer ${bearer}`);
      return headers;
    };
    let res = await fetch(url, {
      ...init,
      headers: makeHeaders(token),
      signal: init?.signal ?? AbortSignal.timeout(20_000),
    });
    if (res.status === 401) {
      await res.body?.cancel().catch(() => {});
      token = await this.getValidAccessToken(spec, true);
      res = await fetch(url, {
        ...init,
        headers: makeHeaders(token),
        signal: init?.signal ?? AbortSignal.timeout(20_000),
      });
    }
    return res;
  }

  #toPublicFlowStatus(flow: PendingOAuthFlow): ConnectorOAuthFlowStatus {
    return {
      flowId: flow.flowId,
      connectorId: flow.spec.connectorId,
      status: flow.status,
      authUrl: flow.status === "pending" ? flow.authUrl : null,
      redirectUri: flow.redirectUri,
      loopbackPort: flow.loopbackPort,
      error: flow.error,
      updatedAt: flow.updatedAt,
    };
  }

  #pruneExpiredFlows(): void {
    const now = Date.now();
    for (const [id, flow] of this.#flowsById.entries()) {
      if (now - flow.createdAtMs > FLOW_TTL_MS) {
        this.#flowsById.delete(id);
        this.#flowIdByState.delete(flow.state);
      }
    }
  }
}
