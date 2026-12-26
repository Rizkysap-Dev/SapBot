/** Returns true when a URL points at a local loopback host rather than a remote/VPS host. */
export function isLoopbackHttpUrl(rawUrl?: string | null): boolean {
  const trimmed = rawUrl?.trim();
  if (!trimmed) return false;
  return /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:\/|$)/i.test(trimmed);
}

/**
 * Resolves an OAuth callback redirect URI for Mobile clients.
 * When targeting a remote/VPS server (`serverBaseUrl` is non-loopback),
 * empty or loopback (`127.0.0.1` / `localhost`) defaults are translated to
 * `<serverBaseUrl><callbackPath>` so browser sign-in returns directly to the VPS.
 */
export function resolveMobileOAuthRedirectUri(params: {
  providedRedirectUri?: string | null;
  serverBaseUrl?: string | null;
  callbackPath: string;
}): string | undefined {
  const cleanBase = params.serverBaseUrl?.trim().replace(/\/+$/, "") || "";
  const cleanPath = params.callbackPath.startsWith("/") ? params.callbackPath : `/${params.callbackPath}`;
  const provided = params.providedRedirectUri?.trim() || "";
  const isRemoteHttps = /^https:\/\//i.test(cleanBase) && !isLoopbackHttpUrl(cleanBase);

  if (!isRemoteHttps) {
    return provided || (isLoopbackHttpUrl(cleanBase) ? `${cleanBase}${cleanPath}` : undefined);
  }
  if (!provided || isLoopbackHttpUrl(provided)) {
    return `${cleanBase}${cleanPath}`;
  }
  return provided;
}
