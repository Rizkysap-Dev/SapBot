import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";

export type KeychainSecretReader = (service: string, account?: string) => string | null;

function readCredentialExpiryMs(oauth: Record<string, unknown>, accessToken: string | null): number | null {
  const rawExpiry = oauth.expiresAt ?? oauth.expires_at ?? oauth.expiry;
  if (typeof rawExpiry === "number" && Number.isFinite(rawExpiry)) {
    return rawExpiry < 1_000_000_000_000 ? rawExpiry * 1000 : rawExpiry;
  }
  if (typeof rawExpiry === "string" && rawExpiry.trim()) {
    const parsed = Date.parse(rawExpiry);
    if (Number.isFinite(parsed)) return parsed;
  }
  if (accessToken?.split(".").length === 3) {
    try {
      const payload = JSON.parse(
        Buffer.from(accessToken.split(".")[1] ?? "", "base64url").toString("utf8"),
      ) as {
        exp?: unknown;
      };
      if (typeof payload.exp === "number" && Number.isFinite(payload.exp)) return payload.exp * 1000;
    } catch {
      // Ignore malformed JWT payloads
    }
  }
  return null;
}

/**
 * Safely query a generic password entry from the macOS Keychain without blocking or mutating state.
 * Skips live OS lookups during automated tests unless an explicit reader override is supplied.
 */
export const readMacKeychainSecretSync: KeychainSecretReader = (service, account) => {
  if (
    process.platform !== "darwin" ||
    process.env.SAPBOT_DISABLE_KEYCHAIN_PROBE === "1" ||
    process.env.NODE_ENV === "test"
  ) {
    return null;
  }
  try {
    const args = ["find-generic-password", "-w", "-s", service];
    if (account) {
      args.push("-a", account);
    }
    const output = execFileSync("/usr/bin/security", args, {
      encoding: "utf8",
      timeout: 1500,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return output.length > 0 ? output : null;
  } catch {
    return null;
  }
};

function decodeJwtEmail(token: string | null | undefined): string | null {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length < 2 || !parts[1]) return null;
  try {
    const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const pad = b64.length % 4 === 0 ? "" : "=".repeat(4 - (b64.length % 4));
    const parsed = JSON.parse(Buffer.from(`${b64}${pad}`, "base64").toString("utf8")) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const email = (parsed as Record<string, unknown>).email;
      return typeof email === "string" && email.trim() ? email.trim() : null;
    }
    return null;
  } catch {
    return null;
  }
}

export interface KeychainIdentityResult {
  signedIn: boolean;
  email: string | null;
  plan: string | null;
}

/** Resolve Claude Code OAuth credentials stored in macOS Keychain for default or isolated config dirs. */
export function readClaudeKeychainIdentity(
  profileDir: string,
  reader: KeychainSecretReader = readMacKeychainSecretSync,
): KeychainIdentityResult {
  const defaultDir = path.resolve(os.homedir(), ".claude");
  const resolvedDir = path.resolve(profileDir);
  const service =
    resolvedDir === defaultDir
      ? "Claude Code-credentials"
      : `Claude Code-credentials-${createHash("sha256").update(resolvedDir).digest("hex").slice(0, 8)}`;

  const raw = reader(service);
  if (!raw) {
    return { signedIn: false, email: null, plan: null };
  }

  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const obj = parsed as Record<string, unknown>;
      const oauth =
        obj.claudeAiOauth && typeof obj.claudeAiOauth === "object"
          ? (obj.claudeAiOauth as Record<string, unknown>)
          : obj;
      const accessToken =
        typeof oauth.accessToken === "string" && oauth.accessToken.trim()
          ? oauth.accessToken.trim()
          : typeof oauth.refreshToken === "string" && oauth.refreshToken.trim()
            ? oauth.refreshToken.trim()
            : null;
      const plan =
        typeof oauth.subscriptionType === "string" && oauth.subscriptionType.trim()
          ? oauth.subscriptionType.trim()
          : typeof oauth.billingType === "string" && oauth.billingType.trim()
            ? oauth.billingType.trim()
            : null;
      const email =
        typeof obj.email === "string" && obj.email.trim()
          ? obj.email.trim()
          : typeof obj.emailAddress === "string" && obj.emailAddress.trim()
            ? obj.emailAddress.trim()
            : null;
      const expiresAtMs = readCredentialExpiryMs(oauth, accessToken);
      const refreshToken =
        typeof oauth.refreshToken === "string" && oauth.refreshToken.trim()
          ? oauth.refreshToken.trim()
          : null;
      const expired = expiresAtMs !== null && expiresAtMs <= Date.now() && !refreshToken;
      return { signedIn: Boolean((accessToken || email) && !expired), email, plan };
    }
  } catch {
    // Non-JSON opaque secret still proves a stored credential exists
  }

  return { signedIn: raw.trim().length > 0, email: null, plan: null };
}

/** Resolve Cursor CLI access token from macOS Keychain when scanning the default user profile. */
export function readCursorKeychainIdentity(
  profileDir: string,
  reader: KeychainSecretReader = readMacKeychainSecretSync,
): KeychainIdentityResult {
  const resolvedDir = path.resolve(profileDir);
  const defaultCursor = path.resolve(os.homedir(), ".cursor");
  const defaultXdgCursor = path.resolve(os.homedir(), ".config", "cursor");
  if (resolvedDir !== defaultCursor && resolvedDir !== defaultXdgCursor) {
    return { signedIn: false, email: null, plan: null };
  }

  const raw = reader("cursor-access-token", "cursor-user") ?? reader("cursor-access-token");
  if (!raw) {
    return { signedIn: false, email: null, plan: null };
  }

  let email = decodeJwtEmail(raw);
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const obj = parsed as Record<string, unknown>;
      if (typeof obj.email === "string" && obj.email.trim()) {
        email = obj.email.trim();
      } else if (!email && typeof obj.accessToken === "string") {
        email = decodeJwtEmail(obj.accessToken);
      }
    }
  } catch {
    // Plain JWT or opaque token string
  }

  const expiresAtMs = readCredentialExpiryMs({}, raw.includes(".") ? raw : null);
  return { signedIn: !(expiresAtMs !== null && expiresAtMs <= Date.now()), email, plan: "cursor" };
}

/** Check whether GitHub Copilot CLI holds an OS Keychain token for the given account handle. */
export function hasCopilotKeychainToken(
  loginUser: string | null,
  reader: KeychainSecretReader = readMacKeychainSecretSync,
): boolean {
  const candidates: Array<[string, string | undefined]> = [
    ["copilot-cli", loginUser ?? undefined],
    ["copilot-cli", undefined],
    ["github.com", loginUser ?? undefined],
  ];
  for (const [service, account] of candidates) {
    if (reader(service, account)) {
      return true;
    }
  }
  return false;
}
