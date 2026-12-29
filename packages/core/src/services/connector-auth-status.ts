import type { ConnectorAuthState } from "@sapbot/contracts";

export function classifyConnectorHttpStatus(
  status: number,
  headers?: { get(name: string): string | null },
): ConnectorAuthState {
  if (status === 401) return "expired";
  if (status === 429) return "rate_limited";
  if (status === 403) {
    const remaining = headers?.get("x-ratelimit-remaining") ?? headers?.get("X-RateLimit-Remaining");
    return remaining === "0" ? "rate_limited" : "insufficient_permissions";
  }
  if (status >= 500) return "provider_unavailable";
  return "provider_unavailable";
}

export function isConnectorAuthHttpStatus(status: number): boolean {
  return status === 401 || status === 403 || status === 429 || status >= 500;
}

export function formatConnectorAuthError(
  provider: string,
  action: string,
  status: number,
  authState: ConnectorAuthState,
  storedCredential: boolean,
): string {
  const reconnect = storedCredential
    ? ` Reconnect ${provider} in Settings. SapBot did not fall back to another local account because a stored credential is configured.`
    : ` Connect ${provider} in Settings.`;
  if (authState === "expired") {
    return `${provider} ${action} failed: stored credential expired or was revoked (HTTP ${status}).${reconnect} This is not an empty result.`;
  }
  if (authState === "insufficient_permissions") {
    return `${provider} ${action} failed: credential is missing required permissions (HTTP ${status}).${reconnect} This is not an empty result.`;
  }
  if (authState === "rate_limited") {
    return `${provider} ${action} failed: rate limit reached (HTTP ${status}). Retry later. This is not an empty result.`;
  }
  return `${provider} ${action} failed: provider unavailable (HTTP ${status}). Retry later. This is not an empty result.`;
}

export async function readGitHubHttpFailure(
  action: string,
  res: Response,
  storedPat: boolean,
): Promise<Error> {
  await res.body?.cancel().catch(() => {});
  if (isConnectorAuthHttpStatus(res.status)) {
    const authState = classifyConnectorHttpStatus(res.status, res.headers);
    return Object.assign(
      new Error(formatConnectorAuthError("GitHub", action, res.status, authState, storedPat)),
      {
        authState,
        status: res.status,
      },
    );
  }
  return new Error(`GitHub ${action} failed (HTTP ${res.status}).`);
}
