import type { LinkedInConnectorStatus } from "@sapbot/contracts";
import type { SapBotDatabase } from "../storage/database.js";
import {
  DEFAULT_LINKEDIN_LOOPBACK_PORT,
  type ExternalOAuthConnectorManager,
  maskClientId,
  type OAuthConnectorProviderSpec,
  type StoredExternalOAuthRecord,
} from "./external-oauth-connector.js";

export const LINKEDIN_DEFAULT_SCOPES = ["openid", "profile", "email", "w_member_social"] as const;

export const LINKEDIN_OAUTH_SPEC: OAuthConnectorProviderSpec = {
  connectorId: "linkedin",
  storageKey: "linkedin",
  authorizeEndpoint: "https://www.linkedin.com/oauth/v2/authorization",
  tokenEndpoint: "https://www.linkedin.com/oauth/v2/accessToken",
  defaultScopes: LINKEDIN_DEFAULT_SCOPES,
  preferredLoopbackPort: DEFAULT_LINKEDIN_LOOPBACK_PORT,
  supportsPkce: false,
};

const LINKEDIN_REST_VERSION = process.env.SAPBOT_LINKEDIN_VERSION?.trim() || "202601";

/**
 * Native LinkedIn OAuth 2.0 & social publishing connector supporting member
 * profile inspection, post creation, and post deletion with explicit confirmation gates.
 */
export class LinkedInConnectorService {
  constructor(
    private readonly db: SapBotDatabase,
    private readonly oauth: ExternalOAuthConnectorManager,
  ) {}

  async getStatus(): Promise<LinkedInConnectorStatus> {
    const stored = this.oauth.getStoredRecord(LINKEDIN_OAUTH_SPEC);
    const defaultRedirectUri = await this.oauth.resolveDefaultRedirectUri(LINKEDIN_OAUTH_SPEC);
    if (!stored) {
      return {
        configured: false,
        connected: false,
        hasClientSecret: false,
        clientIdPreview: null,
        memberUrn: null,
        displayName: null,
        email: null,
        scopes: [...LINKEDIN_DEFAULT_SCOPES],
        expiresAt: null,
        defaultRedirectUri,
        error: null,
        authState: "disconnected",
        reconnectRequired: false,
      };
    }

    let memberUrn = stored.accountId ?? null;
    let displayName = stored.accountName ?? null;
    let email = stored.accountEmail ?? null;
    let error: string | null = null;

    if (stored.accessToken && !memberUrn) {
      try {
        const profile = await this.getProfile();
        memberUrn = typeof profile.memberUrn === "string" ? profile.memberUrn : memberUrn;
        displayName = typeof profile.displayName === "string" ? profile.displayName : displayName;
        email = typeof profile.email === "string" ? profile.email : email;
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
      }
    }

    const current = this.oauth.getStoredRecord(LINKEDIN_OAUTH_SPEC) ?? stored;
    const isExpiredWithoutRefresh = Boolean(
      current.accessToken &&
        typeof current.expiresAtMs === "number" &&
        current.expiresAtMs <= Date.now() &&
        !current.refreshToken,
    );
    const terminalAuthError = Boolean(current.lastAuthError);

    return {
      configured: Boolean(current.clientId),
      connected: Boolean(current.accessToken) && !isExpiredWithoutRefresh && !terminalAuthError,
      hasClientSecret: Boolean(current.clientSecret),
      clientIdPreview: maskClientId(current.clientId),
      memberUrn,
      displayName,
      email,
      scopes: current.scopes.length > 0 ? current.scopes : [...LINKEDIN_DEFAULT_SCOPES],
      expiresAt: current.expiresAtMs ? new Date(current.expiresAtMs).toISOString() : null,
      defaultRedirectUri,
      error:
        error ??
        current.lastAuthError ??
        (isExpiredWithoutRefresh
          ? "LinkedIn OAuth token expired (60-day lifetime). Please reconnect."
          : null),
      authState:
        isExpiredWithoutRefresh || terminalAuthError
          ? "expired"
          : current.accessToken
            ? "connected"
            : current.clientId
              ? "ready"
              : "disconnected",
      reconnectRequired: isExpiredWithoutRefresh || terminalAuthError,
    };
  }

  async getProfile(): Promise<Record<string, unknown>> {
    const stored = this.oauth.getStoredRecord(LINKEDIN_OAUTH_SPEC);
    const userInfoRes = await this.oauth.authorizedFetch(
      LINKEDIN_OAUTH_SPEC,
      "https://api.linkedin.com/v2/userinfo",
    );
    if (userInfoRes.ok) {
      const info = (await userInfoRes.json()) as {
        sub?: string;
        name?: string;
        email?: string;
        picture?: string;
      };
      const memberUrn = info.sub ? `urn:li:person:${info.sub}` : undefined;
      // Re-read record AFTER authorizedFetch so refreshed OAuth tokens are never overwritten.
      const latestStored = this.oauth.getStoredRecord(LINKEDIN_OAUTH_SPEC) ?? stored;
      if (latestStored) {
        const updated: StoredExternalOAuthRecord = {
          ...latestStored,
          accountId: memberUrn ?? latestStored.accountId,
          accountName: info.name ?? latestStored.accountName,
          accountEmail: info.email ?? latestStored.accountEmail,
          updatedAt: new Date().toISOString(),
        };
        this.db.saveConnectorConfig(LINKEDIN_OAUTH_SPEC.storageKey, updated);
      }
      return {
        memberUrn,
        displayName: info.name ?? null,
        email: info.email ?? null,
        picture: info.picture ?? null,
      };
    }
    await userInfoRes.body?.cancel().catch(() => {});

    const meRes = await this.oauth.authorizedFetch(LINKEDIN_OAUTH_SPEC, "https://api.linkedin.com/v2/me", {
      headers: { "X-Restli-Protocol-Version": "2.0.0" },
    });
    if (!meRes.ok) {
      throw new Error(
        `LinkedIn get_profile failed (HTTP ${meRes.status}): ${(await meRes.text()).slice(0, 300)}`,
      );
    }
    const me = (await meRes.json()) as {
      id?: string;
      localizedFirstName?: string;
      localizedLastName?: string;
    };
    const memberUrn = me.id ? `urn:li:person:${me.id}` : undefined;
    const displayName =
      [me.localizedFirstName, me.localizedLastName].filter(Boolean).join(" ").trim() || null;
    const latestStoredMe = this.oauth.getStoredRecord(LINKEDIN_OAUTH_SPEC) ?? stored;
    if (latestStoredMe && memberUrn) {
      const updated: StoredExternalOAuthRecord = {
        ...latestStoredMe,
        accountId: memberUrn,
        accountName: displayName ?? latestStoredMe.accountName,
        updatedAt: new Date().toISOString(),
      };
      this.db.saveConnectorConfig(LINKEDIN_OAUTH_SPEC.storageKey, updated);
    }
    return {
      memberUrn,
      displayName,
      email: latestStoredMe?.accountEmail ?? null,
    };
  }

  async createPost(input: {
    text: string;
    visibility?: "PUBLIC" | "CONNECTIONS";
    articleUrl?: string;
    articleTitle?: string;
  }): Promise<Record<string, unknown>> {
    const stored = this.oauth.getStoredRecord(LINKEDIN_OAUTH_SPEC);
    let authorUrn = stored?.accountId;
    if (!authorUrn) {
      const profile = await this.getProfile();
      authorUrn = typeof profile.memberUrn === "string" ? profile.memberUrn : undefined;
    }
    if (!authorUrn) {
      throw new Error("Could not resolve LinkedIn member URN for author.");
    }

    const visibility = input.visibility === "CONNECTIONS" ? "CONNECTIONS" : "PUBLIC";
    const restPayload: Record<string, unknown> = {
      author: authorUrn,
      commentary: input.text,
      visibility,
      distribution: {
        feedDistribution: "MAIN_FEED",
        targetEntities: [],
        thirdPartyDistributionChannels: [],
      },
      lifecycleState: "PUBLISHED",
      isReshareDisabledByAuthor: false,
    };
    if (input.articleUrl?.trim()) {
      restPayload.content = {
        article: {
          source: input.articleUrl.trim(),
          title: input.articleTitle?.trim() || input.articleUrl.trim(),
        },
      };
    }

    const restRes = await this.oauth.authorizedFetch(
      LINKEDIN_OAUTH_SPEC,
      "https://api.linkedin.com/rest/posts",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Restli-Protocol-Version": "2.0.0",
          "LinkedIn-Version": LINKEDIN_REST_VERSION,
        },
        body: JSON.stringify(restPayload),
      },
    );
    if (restRes.ok) {
      const postId = restRes.headers.get("x-restli-id") ?? "";
      await restRes.body?.cancel().catch(() => {});
      return {
        ok: true,
        postUrn: postId,
        visibility,
        url: postId ? `https://www.linkedin.com/feed/update/${encodeURIComponent(postId)}` : undefined,
      };
    }
    const restErr = await restRes.text().catch(() => "");

    // Fallback to /v2/ugcPosts if /rest/posts rejects REST version on older app configurations.
    const ugcRes = await this.oauth.authorizedFetch(
      LINKEDIN_OAUTH_SPEC,
      "https://api.linkedin.com/v2/ugcPosts",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Restli-Protocol-Version": "2.0.0",
        },
        body: JSON.stringify({
          author: authorUrn,
          lifecycleState: "PUBLISHED",
          specificContent: {
            "com.linkedin.ugc.ShareContent": {
              shareCommentary: { text: input.text },
              shareMediaCategory: input.articleUrl?.trim() ? "ARTICLE" : "NONE",
              ...(input.articleUrl?.trim()
                ? {
                    media: [
                      {
                        status: "READY",
                        originalUrl: input.articleUrl.trim(),
                        title: { text: input.articleTitle?.trim() || input.articleUrl.trim() },
                      },
                    ],
                  }
                : {}),
            },
          },
          visibility: {
            "com.linkedin.ugc.MemberNetworkVisibility": visibility,
          },
        }),
      },
    );
    if (!ugcRes.ok) {
      const ugcErr = await ugcRes.text().catch(() => "");
      throw new Error(
        `LinkedIn create_post failed (rest HTTP ${restRes.status}: ${restErr.slice(0, 150)}; ugc HTTP ${ugcRes.status}: ${ugcErr.slice(0, 150)})`,
      );
    }
    const ugcJson = (await ugcRes.json().catch(() => ({}))) as { id?: string };
    const ugcId = ugcJson.id ?? ugcRes.headers.get("x-restli-id") ?? "";
    return {
      ok: true,
      postUrn: ugcId,
      visibility,
      url: ugcId ? `https://www.linkedin.com/feed/update/${encodeURIComponent(ugcId)}` : undefined,
    };
  }

  async deletePost(postUrn: string): Promise<Record<string, unknown>> {
    const trimmed = postUrn.trim();
    if (!trimmed) {
      throw new Error("postUrn is required to delete a LinkedIn post.");
    }
    const encoded = encodeURIComponent(trimmed);
    const restRes = await this.oauth.authorizedFetch(
      LINKEDIN_OAUTH_SPEC,
      `https://api.linkedin.com/rest/posts/${encoded}`,
      {
        method: "DELETE",
        headers: {
          "X-Restli-Protocol-Version": "2.0.0",
          "LinkedIn-Version": LINKEDIN_REST_VERSION,
        },
      },
    );
    if (restRes.ok) {
      await restRes.body?.cancel().catch(() => {});
      return { ok: true, deletedUrn: trimmed };
    }
    await restRes.body?.cancel().catch(() => {});

    const ugcRes = await this.oauth.authorizedFetch(
      LINKEDIN_OAUTH_SPEC,
      `https://api.linkedin.com/v2/ugcPosts/${encoded}`,
      {
        method: "DELETE",
        headers: { "X-Restli-Protocol-Version": "2.0.0" },
      },
    );
    if (!ugcRes.ok) {
      throw new Error(
        `LinkedIn delete_post failed (HTTP ${ugcRes.status}): ${(await ugcRes.text()).slice(0, 300)}`,
      );
    }
    await ugcRes.body?.cancel().catch(() => {});
    return { ok: true, deletedUrn: trimmed };
  }
}
