import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export interface ConfirmedProviderAuthRecord {
  providerId: string;
  profileDir: string;
  authMethodId: string | null;
  email: string | null;
  plan: string | null;
  label: string | null;
  confirmedAt: string;
}

// A previous successful probe is a short-lived hint, not a permanent credential.
export const CONFIRMED_AUTH_TTL_MS = 24 * 60 * 60 * 1000;
function isFreshConfirmation(obj: Record<string, unknown>): boolean {
  if (typeof obj.confirmedAt !== "string") return false;
  const confirmed = Date.parse(obj.confirmedAt);
  const age = Date.now() - confirmed;
  return (
    Number.isFinite(confirmed) &&
    age >= -5 * 60_000 &&
    age < CONFIRMED_AUTH_TTL_MS &&
    typeof obj.profileDir === "string" &&
    existsSync(obj.profileDir)
  );
}

function resolveConfirmedAuthRoot(allowImplicitTestRoot = false): string | null {
  const explicit = process.env.SAPBOT_CONFIRMED_AUTH_DIR?.trim();
  if (explicit) return path.resolve(explicit);

  const dataDir = process.env.SAPBOT_DATA_DIR?.trim();
  if (dataDir) {
    return path.join(path.resolve(dataDir), "provider-auth-confirmed");
  }

  if (process.env.NODE_ENV === "test" && !allowImplicitTestRoot) {
    return null;
  }

  const home = os.homedir();
  if (process.platform === "darwin") {
    return path.join(home, "Library", "Application Support", "SapBot", "provider-auth-confirmed");
  }
  return path.join(home, ".sapbot", "provider-auth-confirmed");
}

function confirmationFilePath(root: string, providerId: string, profileDir: string): string {
  const key = `${providerId}::${path.resolve(profileDir)}`;
  const hash = createHash("sha256").update(key).digest("hex").slice(0, 24);
  return path.join(root, `${providerId.replace(/[^a-z0-9_-]/gi, "-")}-${hash}.json`);
}

/**
 * Persist protocol-verified authentication state keyed by `(providerId, profileDir)`.
 * Ensures Keychain-backed or ACP-authenticated accounts stay recognized across restarts.
 */
export function recordConfirmedProviderAuth(input: {
  providerId: string;
  profileDir: string;
  authMethodId?: string | null;
  email?: string | null;
  plan?: string | null;
  label?: string | null;
}): ConfirmedProviderAuthRecord | null {
  const root = resolveConfirmedAuthRoot(false);
  if (!root) return null;

  const resolvedProfile = path.resolve(input.profileDir);
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const record: ConfirmedProviderAuthRecord = {
    providerId: input.providerId,
    profileDir: resolvedProfile,
    authMethodId: input.authMethodId?.trim() || null,
    email: input.email?.trim() || null,
    plan: input.plan?.trim() || null,
    label: input.label?.trim() || null,
    confirmedAt: new Date().toISOString(),
  };

  const filePath = confirmationFilePath(root, input.providerId, resolvedProfile);
  writeFileSync(filePath, JSON.stringify(record, null, 2), { encoding: "utf8", mode: 0o600 });
  return record;
}

/** Read a previously confirmed authentication record for `(providerId, profileDir)`. */
export function getConfirmedProviderAuth(
  providerId: string,
  profileDir: string,
): ConfirmedProviderAuthRecord | null {
  const root = resolveConfirmedAuthRoot(false);
  if (!root || !existsSync(root)) return null;

  const resolvedProfile = path.resolve(profileDir);
  const filePath = confirmationFilePath(root, providerId, resolvedProfile);
  if (!existsSync(filePath)) return null;

  try {
    const raw = JSON.parse(readFileSync(filePath, "utf8")) as unknown;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const obj = raw as Record<string, unknown>;
    if (!isFreshConfirmation(obj)) return null;
    if (obj.providerId !== providerId) return null;
    if (typeof obj.profileDir !== "string" || path.resolve(obj.profileDir) !== resolvedProfile) {
      return null;
    }
    return {
      providerId,
      profileDir: resolvedProfile,
      authMethodId: typeof obj.authMethodId === "string" ? obj.authMethodId : null,
      email: typeof obj.email === "string" ? obj.email : null,
      plan: typeof obj.plan === "string" ? obj.plan : null,
      label: typeof obj.label === "string" ? obj.label : null,
      confirmedAt: typeof obj.confirmedAt === "string" ? obj.confirmedAt : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

/** List all confirmed provider auth records stored on this host. */
export function listConfirmedProviderAuths(providerId?: string): ConfirmedProviderAuthRecord[] {
  const root = resolveConfirmedAuthRoot(false);
  if (!root || !existsSync(root)) return [];
  const results: ConfirmedProviderAuthRecord[] = [];
  try {
    for (const entry of readdirSync(root)) {
      if (!entry.endsWith(".json")) continue;
      if (providerId && !entry.startsWith(`${providerId.replace(/[^a-z0-9_-]/gi, "-")}-`)) continue;
      try {
        const parsed = JSON.parse(readFileSync(path.join(root, entry), "utf8")) as unknown;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
        const obj = parsed as Record<string, unknown>;
        if (!isFreshConfirmation(obj)) continue;
        if (typeof obj.providerId !== "string" || typeof obj.profileDir !== "string") continue;
        if (providerId && obj.providerId !== providerId) continue;
        results.push({
          providerId: obj.providerId,
          profileDir: path.resolve(obj.profileDir),
          authMethodId: typeof obj.authMethodId === "string" ? obj.authMethodId : null,
          email: typeof obj.email === "string" ? obj.email : null,
          plan: typeof obj.plan === "string" ? obj.plan : null,
          label: typeof obj.label === "string" ? obj.label : null,
          confirmedAt: typeof obj.confirmedAt === "string" ? obj.confirmedAt : new Date().toISOString(),
        });
      } catch {
        // Ignore corrupt entry
      }
    }
  } catch {
    return [];
  }
  return results;
}

/** Clear stored auth confirmation records for a provider or specific profile directory on sign-out / auth loss. */
export function clearConfirmedProviderAuth(providerId: string, profileDir?: string | null): void {
  const root = resolveConfirmedAuthRoot(false);
  if (!root || !existsSync(root)) return;

  if (profileDir?.trim()) {
    const filePath = confirmationFilePath(root, providerId, path.resolve(profileDir));
    try {
      rmSync(filePath, { force: true });
    } catch {
      // Ignore cleanup errors
    }
    return;
  }

  // Remove expired/corrupt records too, even though discovery no longer returns them.
  const prefix = `${providerId.replace(/[^a-z0-9_-]/gi, "-")}-`;
  let entries: string[];
  try {
    entries = readdirSync(root);
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.startsWith(prefix) || !/^[a-f0-9]{24}\.json$/.test(entry.slice(prefix.length))) continue;
    try {
      rmSync(path.join(root, entry), { force: true });
    } catch {
      /* Ignore cleanup errors. */
    }
  }
}
