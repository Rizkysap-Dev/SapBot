import { createHash, randomBytes, randomUUID, scrypt, scryptSync, timingSafeEqual } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import type { AuthDeviceSession, AuthDeviceStatus } from "@sapbot/contracts";
import { TaskPool } from "../runtime/resource-guards.js";
import { type AuthDeviceRow, mapAuthDeviceRow, nowIso } from "./row-mappers.js";
import type { VaultStore } from "./vault-store.js";

const authScryptPool = new TaskPool(1);

const scryptAsync = promisify(scrypt) as (
  password: string,
  salt: string,
  keylen: number,
  options: { N: number; r: number; p: number },
) => Promise<Buffer>;

function hashAuthPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, 64, { N: 16_384, r: 8, p: 1 }).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

function verifyAuthPasswordHash(password: string, stored: string): boolean {
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = scryptSync(password, salt, 64, { N: 16_384, r: 8, p: 1 });
    const expected = Buffer.from(expectedHex, "hex");
    if (derived.length !== expected.length) return false;
    return timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

async function verifyAuthPasswordHashAsync(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = await scryptAsync(password, salt, 64, { N: 16_384, r: 8, p: 1 });
    const expected = Buffer.from(expectedHex, "hex");
    if (derived.length !== expected.length) return false;
    return timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function hashAuthDeviceToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export interface AuthPasskeyRecord {
  id: string;
  userId: string;
  credentialId: string;
  label: string;
  publicKeyJwk: string;
  algorithm: number;
  signCount: number;
  transports: string[];
  createdAt: string;
  lastUsedAt: string | null;
}

export interface AuthPasskeySummary {
  id: string;
  userId: string;
  credentialId: string;
  label: string;
  algorithm: number;
  transports: string[];
  createdAt: string;
  lastUsedAt: string | null;
}

interface AuthPasskeyRow {
  id: string;
  user_id: string;
  credential_id: string;
  label: string;
  public_key_jwk: string;
  algorithm: number;
  sign_count: number;
  transports_json: string;
  created_at: string;
  last_used_at: string | null;
}

function mapAuthPasskeyRow(row: AuthPasskeyRow): AuthPasskeyRecord {
  let transports: string[] = [];
  try {
    const parsed = JSON.parse(row.transports_json) as unknown;
    if (Array.isArray(parsed)) {
      transports = parsed.filter((item): item is string => typeof item === "string");
    }
  } catch {
    transports = [];
  }
  return {
    id: row.id,
    userId: row.user_id,
    credentialId: row.credential_id,
    label: row.label,
    publicKeyJwk: row.public_key_jwk,
    algorithm: row.algorithm,
    signCount: row.sign_count,
    transports,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
  };
}

/**
 * Modular SQLite store for built-in single-owner authentication and device sessions.
 */
export class AuthStore {
  readonly #db: DatabaseSync;
  readonly #vault: VaultStore;

  constructor(db: DatabaseSync, vault: VaultStore) {
    this.#db = db;
    this.#vault = vault;
  }

  hasAuthUsers(): boolean {
    const row = this.#db.prepare("SELECT COUNT(*) AS cnt FROM auth_users").get() as { cnt: number };
    return row.cnt > 0;
  }

  createAuthUser(input: { username: string; password: string; totpSecret?: string | null }): {
    id: string;
    username: string;
    createdAt: string;
  } {
    const normalizedUsername = input.username.trim().toLowerCase();
    if (normalizedUsername.length < 2) {
      throw new Error("Username must be at least 2 characters.");
    }
    if (input.password.length < 8) {
      throw new Error("Password must be at least 8 characters.");
    }
    if (this.hasAuthUsers()) {
      throw new Error("Owner account is already configured on this host.");
    }
    const id = randomUUID();
    const now = nowIso();
    const passwordHash = hashAuthPassword(input.password);
    const totpSecretEnc = input.totpSecret?.trim()
      ? this.#vault.encryptSecret(input.totpSecret.trim())
      : null;
    this.#db
      .prepare(
        `INSERT INTO auth_users (id, username, password_hash, totp_secret_enc, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(id, normalizedUsername, passwordHash, totpSecretEnc, now, now);
    return { id, username: normalizedUsername, createdAt: now };
  }

  verifyAuthCredentials(username: string, password: string): { id: string; username: string } | null {
    const normalizedUsername = username.trim().toLowerCase();
    if (!normalizedUsername || !password) return null;
    const row = this.#db
      .prepare("SELECT id, username, password_hash FROM auth_users WHERE username = ?")
      .get(normalizedUsername) as { id: string; username: string; password_hash: string } | undefined;
    if (!row) return null;
    if (!verifyAuthPasswordHash(password, row.password_hash)) {
      return null;
    }
    return { id: row.id, username: row.username };
  }

  async verifyAuthCredentialsAsync(
    username: string,
    password: string,
  ): Promise<{ id: string; username: string } | null> {
    const normalizedUsername = username.trim().toLowerCase();
    if (!normalizedUsername || !password) return null;
    const row = this.#db
      .prepare("SELECT id, username, password_hash FROM auth_users WHERE username = ?")
      .get(normalizedUsername) as { id: string; username: string; password_hash: string } | undefined;
    if (!row) return null;
    if (!(await authScryptPool.run(() => verifyAuthPasswordHashAsync(password, row.password_hash)))) {
      return null;
    }
    return { id: row.id, username: row.username };
  }

  verifyOwnerPassword(password: string): boolean {
    if (!password) return false;
    const rows = this.#db.prepare("SELECT password_hash FROM auth_users").all() as Array<{
      password_hash: string;
    }>;
    if (rows.length === 0) return false;
    return rows.some((row) => verifyAuthPasswordHash(password, row.password_hash));
  }

  async verifyOwnerPasswordAsync(password: string): Promise<boolean> {
    if (!password) return false;
    const rows = this.#db.prepare("SELECT password_hash FROM auth_users").all() as Array<{
      password_hash: string;
    }>;
    if (rows.length === 0) return false;
    for (const row of rows) {
      if (await authScryptPool.run(() => verifyAuthPasswordHashAsync(password, row.password_hash))) {
        return true;
      }
    }
    return false;
  }

  async updateOwnerPasswordAsync(
    currentPassword: string,
    newPassword: string,
  ): Promise<{ id: string; username: string } | null> {
    if (!currentPassword) {
      return null;
    }
    if (newPassword.length < 8 || newPassword.length > 200) {
      throw new Error("New password must be between 8 and 200 characters.");
    }
    const row = this.#db
      .prepare("SELECT id, username, password_hash FROM auth_users ORDER BY created_at ASC LIMIT 1")
      .get() as { id: string; username: string; password_hash: string } | undefined;
    if (!row) {
      throw new Error("Owner account is not configured on this host.");
    }
    if (!(await verifyAuthPasswordHashAsync(currentPassword, row.password_hash))) {
      return null;
    }
    const nextHash = hashAuthPassword(newPassword);
    const now = nowIso();
    this.#db
      .prepare("UPDATE auth_users SET password_hash = ?, updated_at = ? WHERE id = ?")
      .run(nextHash, now, row.id);
    return { id: row.id, username: row.username };
  }

  createAuthDeviceSession(input: {
    userId: string;
    deviceName: string;
    platform?: string;
    status?: AuthDeviceStatus;
    lastIp?: string | null;
    ttlDays?: number;
  }): { device: AuthDeviceSession; token: string } {
    const id = randomUUID();
    const token = `sapbot_dev_${randomBytes(32).toString("hex")}`;
    const tokenHash = hashAuthDeviceToken(token);
    const now = nowIso();
    const ttlDays = Math.max(1, Math.min(365, input.ttlDays ?? 30));
    const expiresAt = new Date(Date.now() + ttlDays * 86_400_000).toISOString();
    const status: AuthDeviceStatus = input.status ?? "active";
    const deviceName = input.deviceName.trim() || "Unknown Device";
    const platform = input.platform?.trim() || "unknown";
    const lastIp = input.lastIp?.trim() || null;

    this.#db
      .prepare(
        `INSERT INTO auth_devices (
          id, user_id, device_name, platform, token_hash, status, last_ip, last_seen_at, expires_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, input.userId, deviceName, platform, tokenHash, status, lastIp, now, expiresAt, now);

    return {
      token,
      device: {
        id,
        userId: input.userId,
        deviceName,
        platform,
        status,
        lastIp,
        lastSeenAt: now,
        expiresAt,
        createdAt: now,
      },
    };
  }

  authenticateDeviceToken(
    rawToken: string,
    clientIp?: string | null,
  ): { device: AuthDeviceSession; userId: string } | null {
    const trimmed = rawToken.trim();
    if (!trimmed.startsWith("sapbot_dev_")) {
      return null;
    }
    const tokenHash = hashAuthDeviceToken(trimmed);
    const row = this.#db.prepare("SELECT * FROM auth_devices WHERE token_hash = ?").get(tokenHash) as
      | AuthDeviceRow
      | undefined;
    if (row?.status !== "active") {
      return null;
    }
    const now = nowIso();
    if (row.expires_at <= now) {
      return null;
    }
    const nextIp = clientIp?.trim() || row.last_ip;
    this.#db
      .prepare("UPDATE auth_devices SET last_seen_at = ?, last_ip = ? WHERE id = ?")
      .run(now, nextIp, row.id);
    return {
      userId: row.user_id,
      device: mapAuthDeviceRow({ ...row, last_seen_at: now, last_ip: nextIp }),
    };
  }

  listAuthDevices(): AuthDeviceSession[] {
    const rows = this.#db
      .prepare("SELECT * FROM auth_devices ORDER BY created_at DESC")
      .all() as unknown as AuthDeviceRow[];
    return rows.map(mapAuthDeviceRow);
  }

  approveAuthDevice(deviceId: string): AuthDeviceSession | null {
    const row = this.#db.prepare("SELECT * FROM auth_devices WHERE id = ?").get(deviceId) as
      | AuthDeviceRow
      | undefined;
    if (!row) return null;
    if (row.status === "revoked") {
      throw new Error("Cannot approve a revoked device session.");
    }
    if (row.status === "pending") {
      this.#db.prepare("UPDATE auth_devices SET status = 'active' WHERE id = ?").run(deviceId);
    }
    const updated = this.#db.prepare("SELECT * FROM auth_devices WHERE id = ?").get(deviceId) as
      | AuthDeviceRow
      | undefined;
    return updated ? mapAuthDeviceRow(updated) : null;
  }

  revokeAuthDevice(deviceId: string): AuthDeviceSession | null {
    const row = this.#db.prepare("SELECT * FROM auth_devices WHERE id = ?").get(deviceId) as
      | AuthDeviceRow
      | undefined;
    if (!row) return null;
    this.#db.prepare("UPDATE auth_devices SET status = 'revoked' WHERE id = ?").run(deviceId);
    const updated = this.#db.prepare("SELECT * FROM auth_devices WHERE id = ?").get(deviceId) as
      | AuthDeviceRow
      | undefined;
    return updated ? mapAuthDeviceRow(updated) : null;
  }

  revokeAuthDeviceByToken(rawToken: string): AuthDeviceSession | null {
    const trimmed = rawToken.trim();
    if (!trimmed.startsWith("sapbot_dev_")) {
      return null;
    }
    const tokenHash = hashAuthDeviceToken(trimmed);
    const row = this.#db.prepare("SELECT * FROM auth_devices WHERE token_hash = ?").get(tokenHash) as
      | AuthDeviceRow
      | undefined;
    if (!row) return null;
    this.#db.prepare("UPDATE auth_devices SET status = 'revoked' WHERE id = ?").run(row.id);
    const updated = this.#db.prepare("SELECT * FROM auth_devices WHERE id = ?").get(row.id) as
      | AuthDeviceRow
      | undefined;
    return updated ? mapAuthDeviceRow(updated) : null;
  }

  cleanupExpiredAuthDevices(nowIsoStr = nowIso()): number {
    const res = this.#db.prepare("DELETE FROM auth_devices WHERE expires_at <= ?").run(nowIsoStr);
    return Number(res.changes ?? 0);
  }

  getPrimaryAuthUser(): { id: string; username: string } | null {
    const row = this.#db
      .prepare("SELECT id, username FROM auth_users ORDER BY created_at ASC LIMIT 1")
      .get() as { id: string; username: string } | undefined;
    return row ?? null;
  }

  hasAuthPasskeys(): boolean {
    const row = this.#db.prepare("SELECT COUNT(*) AS cnt FROM auth_passkeys").get() as { cnt: number };
    return row.cnt > 0;
  }

  listAuthPasskeys(userId?: string): AuthPasskeySummary[] {
    const rows = (userId
      ? this.#db.prepare("SELECT * FROM auth_passkeys WHERE user_id = ? ORDER BY created_at DESC").all(userId)
      : this.#db
          .prepare("SELECT * FROM auth_passkeys ORDER BY created_at DESC")
          .all()) as unknown as AuthPasskeyRow[];
    return rows.map((row) => {
      const full = mapAuthPasskeyRow(row);
      return {
        id: full.id,
        userId: full.userId,
        credentialId: full.credentialId,
        label: full.label,
        algorithm: full.algorithm,
        transports: full.transports,
        createdAt: full.createdAt,
        lastUsedAt: full.lastUsedAt,
      };
    });
  }

  getAuthPasskeyByCredentialId(credentialId: string): AuthPasskeyRecord | null {
    const row = this.#db
      .prepare("SELECT * FROM auth_passkeys WHERE credential_id = ?")
      .get(credentialId.trim()) as AuthPasskeyRow | undefined;
    return row ? mapAuthPasskeyRow(row) : null;
  }

  createAuthPasskey(input: {
    userId: string;
    credentialId: string;
    label: string;
    publicKeyJwk: string;
    algorithm: number;
    signCount: number;
    transports?: string[];
  }): AuthPasskeySummary {
    const id = randomUUID();
    const now = nowIso();
    const cleanLabel = input.label.trim().slice(0, 80) || "Passkey";
    const transports = (input.transports ?? []).filter((t) => typeof t === "string").slice(0, 8);
    this.#db
      .prepare(
        `INSERT INTO auth_passkeys (id, user_id, credential_id, label, public_key_jwk, algorithm, sign_count, transports_json, created_at, last_used_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      )
      .run(
        id,
        input.userId,
        input.credentialId.trim(),
        cleanLabel,
        input.publicKeyJwk,
        input.algorithm,
        Math.max(0, Math.floor(input.signCount)),
        JSON.stringify(transports),
        now,
      );
    return {
      id,
      userId: input.userId,
      credentialId: input.credentialId.trim(),
      label: cleanLabel,
      algorithm: input.algorithm,
      transports,
      createdAt: now,
      lastUsedAt: null,
    };
  }

  touchAuthPasskeyUsage(id: string, nextSignCount: number): void {
    const now = nowIso();
    this.#db
      .prepare("UPDATE auth_passkeys SET sign_count = ?, last_used_at = ? WHERE id = ?")
      .run(Math.max(0, Math.floor(nextSignCount)), now, id);
  }

  deleteAuthPasskey(id: string): boolean {
    const res = this.#db.prepare("DELETE FROM auth_passkeys WHERE id = ?").run(id);
    return Number(res.changes ?? 0) > 0;
  }
}
