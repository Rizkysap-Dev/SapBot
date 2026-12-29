import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  BrowserProxy,
  CreateBrowserProxyInput,
  CreateVaultItemInput,
  UpdateVaultItemInput,
  VaultItem,
} from "@sapbot/contracts";
import {
  type BrowserProxyRow,
  mapBrowserProxyRow,
  mapVaultItemRow,
  nowIso,
  type VaultItemRow,
} from "./row-mappers.js";

export interface VaultKeyProtector {
  requireProtectedStorage?: boolean;
  isAvailable(): boolean;
  protect(plaintext: Buffer): string;
  unprotect(sealed: string): Buffer;
}

export const ENCRYPTED_SECRET_PREFIX = "enc:v1:";
export const VAULT_MASTER_KEY_HEX_SETTING = "vault_master_key_hex";
const BACKUP_KEY_CHECK = "backup_vault_check_v1";
const VAULT_KEY_ENVELOPE_FORMAT = "sapbot-encrypted-vault-key-v1" as const;

export interface EncryptedVaultKeyEnvelope {
  format: typeof VAULT_KEY_ENVELOPE_FORMAT;
  algorithm: "aes-256-gcm";
  kdf: "scrypt";
  kdfParams: { N: number; r: number; p: number; keyLen: number };
  saltHex: string;
  ivHex: string;
  authTagHex: string;
  plaintextSha256Hex: string;
  ciphertextBase64: string;
}

export function encryptPortableVaultKeyHex(masterKeyHex: string, passphrase: string): string {
  const cleanPassphrase = passphrase.trim();
  if (cleanPassphrase.length < 8) {
    throw new Error("Portable backup passphrase must be at least 8 characters.");
  }
  const cleanHex = masterKeyHex.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(cleanHex)) {
    throw new Error("Invalid vault master key: expected 64 hex characters.");
  }
  const plaintext = Buffer.from(cleanHex, "utf8");
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const kdfParams = { N: 16_384, r: 8, p: 1, keyLen: 32 };
  const key = scryptSync(cleanPassphrase, salt, kdfParams.keyLen, {
    N: kdfParams.N,
    r: kdfParams.r,
    p: kdfParams.p,
    maxmem: 64 * 1024 * 1024,
  });
  const saltHex = salt.toString("hex");
  const ivHex = iv.toString("hex");
  const plaintextSha256Hex = createHash("sha256").update(plaintext).digest("hex");
  const aad = Buffer.from(
    `${VAULT_KEY_ENVELOPE_FORMAT}|aes-256-gcm|scrypt|${kdfParams.N}:${kdfParams.r}:${kdfParams.p}:${kdfParams.keyLen}|${saltHex}|${ivHex}|${plaintextSha256Hex}`,
    "utf8",
  );
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(aad);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const envelope: EncryptedVaultKeyEnvelope = {
    format: VAULT_KEY_ENVELOPE_FORMAT,
    algorithm: "aes-256-gcm",
    kdf: "scrypt",
    kdfParams,
    saltHex,
    ivHex,
    authTagHex: authTag.toString("hex"),
    plaintextSha256Hex,
    ciphertextBase64: ciphertext.toString("base64"),
  };
  return JSON.stringify(envelope, null, 2);
}

export function resolvePortableVaultKeyHex(rawKeyContent: string, passphrase?: string): string {
  const trimmed = rawKeyContent.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return trimmed;
  }
  if (!trimmed.startsWith("{")) {
    throw new Error("Invalid vault key format: expected 64 hex chars or encrypted vault key envelope.");
  }
  let parsed: Partial<EncryptedVaultKeyEnvelope>;
  try {
    parsed = JSON.parse(trimmed) as Partial<EncryptedVaultKeyEnvelope>;
  } catch {
    throw new Error("Invalid encrypted vault key file: malformed JSON.");
  }
  if (
    parsed.format !== VAULT_KEY_ENVELOPE_FORMAT ||
    parsed.algorithm !== "aes-256-gcm" ||
    parsed.kdf !== "scrypt" ||
    typeof parsed.saltHex !== "string" ||
    !/^[0-9a-fA-F]{32,128}$/.test(parsed.saltHex) ||
    typeof parsed.ivHex !== "string" ||
    !/^[0-9a-fA-F]{24}$/.test(parsed.ivHex) ||
    typeof parsed.authTagHex !== "string" ||
    !/^[0-9a-fA-F]{32}$/.test(parsed.authTagHex) ||
    typeof parsed.plaintextSha256Hex !== "string" ||
    !/^[0-9a-fA-F]{64}$/.test(parsed.plaintextSha256Hex) ||
    typeof parsed.ciphertextBase64 !== "string" ||
    !parsed.kdfParams
  ) {
    throw new Error("Invalid encrypted vault key envelope metadata.");
  }
  if (!passphrase?.trim()) {
    throw new Error(
      "Backup vault key is encrypted. Provide a passphrase (--passphrase or SAPBOT_BACKUP_PASSPHRASE) to decrypt it.",
    );
  }
  const { N, r, p, keyLen } = parsed.kdfParams;
  if (
    !Number.isInteger(N) ||
    N < 1024 ||
    N > 1_048_576 ||
    (N & (N - 1)) !== 0 ||
    !Number.isInteger(r) ||
    r < 1 ||
    r > 32 ||
    !Number.isInteger(p) ||
    p < 1 ||
    p > 16 ||
    keyLen !== 32
  ) {
    throw new Error("Unsupported KDF parameters in encrypted vault key file.");
  }
  const key = scryptSync(passphrase.trim(), Buffer.from(parsed.saltHex, "hex"), keyLen, {
    N,
    r,
    p,
    maxmem: 64 * 1024 * 1024,
  });
  const aad = Buffer.from(
    `${parsed.format}|${parsed.algorithm}|${parsed.kdf}|${N}:${r}:${p}:${keyLen}|${parsed.saltHex}|${parsed.ivHex}|${parsed.plaintextSha256Hex}`,
    "utf8",
  );
  let plaintext: Buffer;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(parsed.ivHex, "hex"));
    decipher.setAAD(aad);
    decipher.setAuthTag(Buffer.from(parsed.authTagHex, "hex"));
    plaintext = Buffer.concat([
      decipher.update(Buffer.from(parsed.ciphertextBase64, "base64")),
      decipher.final(),
    ]);
  } catch {
    throw new Error("Failed to decrypt backup vault key: invalid passphrase or tampered key file.");
  }
  const actualSha = createHash("sha256").update(plaintext).digest();
  const expectedSha = Buffer.from(parsed.plaintextSha256Hex, "hex");
  if (actualSha.length !== expectedSha.length || !timingSafeEqual(actualSha, expectedSha)) {
    throw new Error("Backup vault key integrity check failed: SHA-256 digest mismatch.");
  }
  const keyHex = plaintext.toString("utf8").trim();
  if (!/^[0-9a-fA-F]{64}$/.test(keyHex)) {
    throw new Error("Decrypted vault key is not a valid 64-character hex master key.");
  }
  return keyHex;
}
export const VAULT_MASTER_KEY_SEALED_SETTING = "vault_master_key_sealed";

export interface VaultStoreOptions {
  dbPath: string;
  vaultKeyProtector?: VaultKeyProtector;
  vaultKeyFilePath?: string | null;
  getSetting: (key: string) => string | null;
  setSetting: (key: string, value: string) => void;
  deleteSetting: (key: string) => void;
}

/** RFC 6238 TOTP generator (6-digit, 30s step, HMAC-SHA1) supporting base32 seeds and otpauth:// URIs. */
export function computeTotpCode(
  secretOrUri: string,
  nowMs = Date.now(),
): { code: string; remainingSeconds: number; period: number } | null {
  let seed = secretOrUri.trim();
  let period = 30;
  let digits = 6;
  if (seed.toLowerCase().startsWith("otpauth://")) {
    try {
      const parsed = new URL(seed);
      seed = parsed.searchParams.get("secret") ?? seed;
      const p = Number(parsed.searchParams.get("period") ?? "30");
      if (Number.isFinite(p) && p > 0) period = Math.floor(p);
      const d = Number(parsed.searchParams.get("digits") ?? "6");
      if (Number.isFinite(d) && d >= 6 && d <= 8) digits = Math.floor(d);
    } catch {
      // Fall back to treating raw string as Base32 seed
    }
  }

  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const clean = seed.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of clean) {
    const idx = alphabet.indexOf(ch);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  if (bytes.length === 0) {
    return null;
  }

  const epochSec = Math.floor(nowMs / 1000);
  const counter = Math.floor(epochSec / period);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(counter), 0);

  const hmac = createHmac("sha1", Buffer.from(bytes)).update(counterBuf).digest();
  const offset = (hmac[hmac.length - 1] ?? 0) & 0x0f;
  const binary =
    (((hmac[offset] ?? 0) & 0x7f) << 24) |
    (((hmac[offset + 1] ?? 0) & 0xff) << 16) |
    (((hmac[offset + 2] ?? 0) & 0xff) << 8) |
    ((hmac[offset + 3] ?? 0) & 0xff);
  const mod = 10 ** digits;
  const code = String(binary % mod).padStart(digits, "0");
  return {
    code,
    remainingSeconds: period - (epochSec % period),
    period,
  };
}

/**
 * Modular SQLite store for encrypted vault items, AES-256-GCM key management,
 * portable backup snapshots, browser proxies, and encrypted connector credentials.
 */
export class VaultStore {
  readonly #db: DatabaseSync;
  readonly #dbPath: string;
  readonly #vaultKeyProtector?: VaultKeyProtector;
  readonly #vaultKeyFilePath: string | null;
  readonly #getSetting: (key: string) => string | null;
  readonly #setSetting: (key: string, value: string) => void;
  readonly #deleteSetting: (key: string) => void;
  #vaultMasterKey: Buffer | null = null;

  constructor(db: DatabaseSync, options: VaultStoreOptions) {
    this.#db = db;
    this.#dbPath = options.dbPath;
    this.#vaultKeyProtector = options.vaultKeyProtector;
    this.#vaultKeyFilePath = options.vaultKeyFilePath ?? null;
    this.#getSetting = options.getSetting;
    this.#setSetting = options.setSetting;
    this.#deleteSetting = options.deleteSetting;
  }

  getResolvedKeyFilePath(): string | null {
    return this.#vaultKeyFilePath ?? (this.#dbPath !== ":memory:" ? `${this.#dbPath}.vault-key` : null);
  }

  needsKeySealUpgrade(): boolean {
    const keyFilePath = this.getResolvedKeyFilePath();
    return Boolean(this.#vaultKeyProtector?.isAvailable() && keyFilePath && existsSync(keyFilePath));
  }

  resetMasterKeyCache(): void {
    this.#vaultMasterKey = null;
  }

  #databaseHasEncryptedVaultMaterial(): boolean {
    try {
      const check = this.#db.prepare("SELECT value FROM settings WHERE key = ?").get(BACKUP_KEY_CHECK) as
        | { value?: string }
        | undefined;
      if (check?.value) return true;
    } catch {
      // Table may not exist during first-boot setup.
    }
    try {
      const sample = this.#db.prepare("SELECT 1 AS present FROM vault_items LIMIT 1").get() as
        | { present?: number }
        | undefined;
      if (sample) return true;
    } catch {
      // Table may not exist during first-boot setup.
    }
    return false;
  }

  #refuseReplacementVaultKey(reason: string): never {
    throw new Error(
      `${reason} Restore the matching vault key from backup. SapBot will not generate a replacement key that would make existing encrypted data unreadable.`,
    );
  }

  #assertCanCreateVaultKey(keyFilePath: string | null): void {
    if (keyFilePath && existsSync(keyFilePath)) {
      this.#refuseReplacementVaultKey(
        `Vault master key file already exists at ${keyFilePath} but could not be used.`,
      );
    }
    if (this.#databaseHasEncryptedVaultMaterial()) {
      this.#refuseReplacementVaultKey(
        "Vault master key is missing, but this database already contains encrypted vault data.",
      );
    }
  }

  getMasterKey(): Buffer {
    if (this.#vaultMasterKey) {
      return this.#vaultMasterKey;
    }

    const protectorAvailable = Boolean(this.#vaultKeyProtector?.isAvailable());
    if (!protectorAvailable && this.#vaultKeyProtector?.requireProtectedStorage) {
      throw new Error("Secure storage unavailable. Unlock your system keyring to access the vault.");
    }
    const keyFilePath = this.getResolvedKeyFilePath();
    const legacyHex = this.#getSetting(VAULT_MASTER_KEY_HEX_SETTING);

    if (protectorAvailable && this.#vaultKeyProtector) {
      const sealed = this.#getSetting(VAULT_MASTER_KEY_SEALED_SETTING);
      if (sealed) {
        const unsealed = this.#vaultKeyProtector.unprotect(sealed);
        if (unsealed.length !== 32) {
          throw new Error("Invalid sealed vault master key length");
        }
        if (legacyHex) {
          this.#deleteSetting(VAULT_MASTER_KEY_HEX_SETTING);
        }
        if (keyFilePath && existsSync(keyFilePath)) {
          unlinkSync(keyFilePath);
        }
        this.#vaultMasterKey = unsealed;
        return unsealed;
      }

      if (keyFilePath && existsSync(keyFilePath)) {
        const fileHex = readFileSync(keyFilePath, "utf8").trim();
        if (/^[0-9a-fA-F]{64}$/.test(fileHex)) {
          const migrated = Buffer.from(fileHex, "hex");
          this.#setSetting(VAULT_MASTER_KEY_SEALED_SETTING, this.#vaultKeyProtector.protect(migrated));
          unlinkSync(keyFilePath);
          if (legacyHex) {
            this.#deleteSetting(VAULT_MASTER_KEY_HEX_SETTING);
          }
          this.#vaultMasterKey = migrated;
          return migrated;
        }
        this.#refuseReplacementVaultKey(
          `Vault master key file at ${keyFilePath} is present but corrupt or encrypted.`,
        );
      }

      if (legacyHex && /^[0-9a-fA-F]{64}$/.test(legacyHex)) {
        const migrated = Buffer.from(legacyHex, "hex");
        this.#setSetting(VAULT_MASTER_KEY_SEALED_SETTING, this.#vaultKeyProtector.protect(migrated));
        this.#deleteSetting(VAULT_MASTER_KEY_HEX_SETTING);
        this.#vaultMasterKey = migrated;
        return migrated;
      }

      this.#assertCanCreateVaultKey(keyFilePath);
      const generated = randomBytes(32);
      this.#setSetting(VAULT_MASTER_KEY_SEALED_SETTING, this.#vaultKeyProtector.protect(generated));
      this.#vaultMasterKey = generated;
      return generated;
    }

    if (this.#getSetting(VAULT_MASTER_KEY_SEALED_SETTING)) {
      throw new Error(
        "Vault master key is protected by OS keychain/safeStorage, which is currently unavailable. Refusing to generate a replacement key.",
      );
    }

    if (keyFilePath && existsSync(keyFilePath)) {
      try {
        chmodSync(keyFilePath, 0o600);
      } catch {
        // Best-effort on filesystems that don't support POSIX mode bits
      }
      const fileHex = readFileSync(keyFilePath, "utf8").trim();
      if (/^[0-9a-fA-F]{64}$/.test(fileHex)) {
        if (legacyHex) {
          this.#deleteSetting(VAULT_MASTER_KEY_HEX_SETTING);
        }
        const key = Buffer.from(fileHex, "hex");
        this.#vaultMasterKey = key;
        return key;
      }
      this.#refuseReplacementVaultKey(
        `Vault master key file at ${keyFilePath} is present but corrupt or encrypted.`,
      );
    }

    if (legacyHex && /^[0-9a-fA-F]{64}$/.test(legacyHex)) {
      const migrated = Buffer.from(legacyHex, "hex");
      if (keyFilePath) {
        writeFileSync(keyFilePath, `${legacyHex}\n`, { encoding: "utf8", mode: 0o600 });
        chmodSync(keyFilePath, 0o600);
      }
      this.#deleteSetting(VAULT_MASTER_KEY_HEX_SETTING);
      this.#vaultMasterKey = migrated;
      return migrated;
    }

    this.#assertCanCreateVaultKey(keyFilePath);
    const generated = randomBytes(32);
    if (keyFilePath) {
      writeFileSync(keyFilePath, `${generated.toString("hex")}\n`, { encoding: "utf8", mode: 0o600 });
      chmodSync(keyFilePath, 0o600);
    }
    this.#vaultMasterKey = generated;
    return generated;
  }

  /**
   * Exports a consistent SQLite snapshot paired with a portable `.vault-key` file (0o600)
   * and strips OS-bound `safeStorage` sealing from the snapshot so it can boot on Linux VPS or another Mac.
   */
  exportPortableBackup(
    destDbPath: string,
    options?: { passphrase?: string },
  ): { dbPath: string; keyFilePath: string; encryptedKey: boolean } {
    return VaultStore.writePortableSnapshot(this.#db, destDbPath, this.snapshotCredentials(), options);
  }

  snapshotCredentials() {
    return { masterKey: this.getMasterKey(), check: this.encryptSecret(BACKUP_KEY_CHECK) };
  }

  static writePortableSnapshot(
    db: DatabaseSync,
    destDbPath: string,
    credentials: { masterKey: Uint8Array; check: string },
    options?: { passphrase?: string },
  ) {
    const resolvedDest = resolve(destDbPath);
    mkdirSync(dirname(resolvedDest), { recursive: true });
    if (existsSync(resolvedDest)) {
      unlinkSync(resolvedDest);
    }
    const masterKey = Buffer.from(credentials.masterKey);
    const escaped = resolvedDest.replaceAll("'", "''");
    db.exec(`VACUUM INTO '${escaped}';`);

    const snapshotDb = new DatabaseSync(resolvedDest);
    try {
      snapshotDb.prepare("DELETE FROM settings WHERE key = ?").run(VAULT_MASTER_KEY_SEALED_SETTING);
      snapshotDb.prepare("DELETE FROM settings WHERE key = ?").run(VAULT_MASTER_KEY_HEX_SETTING);
      // Bind new snapshots to their key even when the user has no saved logins.
      snapshotDb
        .prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)")
        .run(BACKUP_KEY_CHECK, credentials.check, nowIso());
      for (const ftsTable of [
        "messages_fts",
        "memories_fts",
        "channel_messages_fts",
        "knowledge_chunks_fts",
      ]) {
        const exists = snapshotDb
          .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1")
          .get(ftsTable);
        if (exists) {
          snapshotDb.exec(`INSERT INTO ${ftsTable}(${ftsTable}) VALUES('rebuild');`);
        }
      }
    } finally {
      snapshotDb.close();
    }

    try {
      chmodSync(resolvedDest, 0o600);
    } catch {
      // Best-effort on filesystems without POSIX chmod
    }
    const destKeyPath = `${resolvedDest}.vault-key`;
    const cleanPassphrase = options?.passphrase?.trim();
    const keyPayload = cleanPassphrase
      ? `${encryptPortableVaultKeyHex(masterKey.toString("hex"), cleanPassphrase)}\n`
      : `${masterKey.toString("hex")}\n`;
    writeFileSync(destKeyPath, keyPayload, { encoding: "utf8", mode: 0o600 });
    try {
      chmodSync(destKeyPath, 0o600);
    } catch {
      // Best-effort on filesystems without POSIX chmod
    }
    return { dbPath: resolvedDest, keyFilePath: destKeyPath, encryptedKey: Boolean(cleanPassphrase) };
  }

  encryptSecret(plaintext: string): string {
    const key = this.getMasterKey();
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
  }

  static checkBackupKey(db: DatabaseSync, keyHex: string): "valid" | "mismatch" | "unverified" {
    const check = db.prepare("SELECT value FROM settings WHERE key = ?").get(BACKUP_KEY_CHECK);
    const sample = db.prepare("SELECT encrypted_secret FROM vault_items LIMIT 1").get();
    if (!check && !sample) return "unverified";
    const key = Buffer.from(keyHex, "hex");
    try {
      if (check && VaultStore.#openSecret(String(check.value), key) !== BACKUP_KEY_CHECK) return "mismatch";
      if (sample) VaultStore.#openSecret(String(sample.encrypted_secret), key);
      return "valid";
    } catch {
      return "mismatch";
    } finally {
      key.fill(0);
    }
  }

  decryptSecret(payload: string): string {
    const parts = payload.split(":");
    if (parts.length !== 3 || !parts[0] || !parts[1]) return "";
    return VaultStore.#openSecret(payload, this.getMasterKey());
  }

  static #openSecret(payload: string, key: Buffer): string {
    const parts = payload.split(":");
    if (parts.length !== 3) throw new Error("Invalid encrypted payload.");
    const [ivHex, tagHex, dataHex] = parts;
    if (!ivHex || !tagHex || dataHex === undefined) throw new Error("Invalid encrypted payload.");
    if (!/^[0-9a-f]{24}$/i.test(ivHex) || !/^[0-9a-f]{32}$/i.test(tagHex)) {
      throw new Error("Invalid encrypted payload header format.");
    }
    if (dataHex.length % 2 !== 0 || (dataHex.length > 0 && !/^[0-9a-f]+$/i.test(dataHex))) {
      throw new Error("Invalid encrypted payload body format.");
    }
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivHex, "hex"));
    decipher.setAuthTag(Buffer.from(tagHex, "hex"));
    const decrypted = Buffer.concat([decipher.update(Buffer.from(dataHex, "hex")), decipher.final()]);
    return decrypted.toString("utf8");
  }

  tryDecryptSecret(payload: string): string | null {
    try {
      return this.decryptSecret(payload);
    } catch (error) {
      if (error instanceof Error && error.message.includes("Vault master key is protected")) {
        throw error;
      }
      console.warn(
        `[SapBotDatabase] Failed to decrypt encrypted secret: ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  }

  encryptColumnSecret(plaintext: string | null): string | null {
    if (!plaintext) return null;
    return `${ENCRYPTED_SECRET_PREFIX}${this.encryptSecret(plaintext)}`;
  }

  decryptColumnSecret(stored: string | null): string | null {
    if (!stored) return null;
    if (stored.startsWith(ENCRYPTED_SECRET_PREFIX)) {
      return this.tryDecryptSecret(stored.slice(ENCRYPTED_SECRET_PREFIX.length));
    }
    return stored;
  }

  resolveVaultReferenceOrSecret(decrypted: string | null, agentId?: string): string | null {
    if (!decrypted) return null;
    const trimmed = decrypted.trim();
    if (trimmed.toLowerCase().startsWith("vault:")) {
      const vaultId = trimmed.slice("vault:".length).trim();
      if (!vaultId) {
        return null;
      }
      const resolved = this.getVaultSecret(vaultId);
      if (!resolved?.secret) {
        return null;
      }
      if (
        resolved.item.allowedAgentIds.length > 0 &&
        (!agentId || !resolved.item.allowedAgentIds.includes(agentId))
      ) {
        return null;
      }
      return resolved.secret;
    }
    return decrypted;
  }

  listVaultItems(): VaultItem[] {
    const rows = this.#db
      .prepare("SELECT * FROM vault_items ORDER BY label ASC")
      .all() as unknown as VaultItemRow[];
    return rows.map(mapVaultItemRow);
  }

  createVaultItem(input: CreateVaultItemInput): VaultItem {
    const id = randomUUID();
    const now = nowIso();
    const encrypted = this.encryptSecret(input.secret);
    const cleanTotp = input.totpSecret?.trim() || "";
    const encryptedTotp = cleanTotp ? this.encryptSecret(cleanTotp) : null;
    const itemType = input.itemType ?? "login";
    const allowedAgentIds = Array.from(new Set((input.allowedAgentIds ?? []).filter(Boolean)));
    this.#db
      .prepare(
        `INSERT INTO vault_items (id, label, item_type, username, encrypted_secret, encrypted_totp_secret, domain, notes, allowed_agent_ids_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.label,
        itemType,
        input.username,
        encrypted,
        encryptedTotp,
        input.domain,
        input.notes,
        JSON.stringify(allowedAgentIds),
        now,
        now,
      );
    const row = this.#db.prepare("SELECT * FROM vault_items WHERE id = ?").get(id) as
      | VaultItemRow
      | undefined;
    if (!row) throw new Error("Failed to create vault item");
    return mapVaultItemRow(row);
  }

  updateVaultItem(input: UpdateVaultItemInput): VaultItem | null {
    const existing = this.#db.prepare("SELECT * FROM vault_items WHERE id = ?").get(input.id) as
      | VaultItemRow
      | undefined;
    if (!existing) return null;
    const nextLabel = input.label ?? existing.label;
    const nextType = input.itemType ?? existing.item_type ?? "login";
    const nextUsername = input.username ?? existing.username;
    const nextDomain = input.domain ?? existing.domain;
    const nextNotes = input.notes ?? existing.notes;
    const nextSecret =
      input.secret !== undefined ? this.encryptSecret(input.secret) : existing.encrypted_secret;
    let nextTotp = existing.encrypted_totp_secret ?? null;
    if (input.totpSecret !== undefined) {
      const cleanedTotp = input.totpSecret?.trim() || "";
      nextTotp = cleanedTotp ? this.encryptSecret(cleanedTotp) : null;
    }
    const nextAllowedAgentsJson =
      input.allowedAgentIds !== undefined
        ? JSON.stringify(Array.from(new Set(input.allowedAgentIds.filter(Boolean))))
        : (existing.allowed_agent_ids_json ?? "[]");
    const updatedAt = nowIso();
    this.#db
      .prepare(
        `UPDATE vault_items
         SET label = ?, item_type = ?, username = ?, encrypted_secret = ?, encrypted_totp_secret = ?,
             domain = ?, notes = ?, allowed_agent_ids_json = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        nextLabel,
        nextType,
        nextUsername,
        nextSecret,
        nextTotp,
        nextDomain,
        nextNotes,
        nextAllowedAgentsJson,
        updatedAt,
        input.id,
      );
    const updated = this.#db.prepare("SELECT * FROM vault_items WHERE id = ?").get(input.id) as
      | VaultItemRow
      | undefined;
    return updated ? mapVaultItemRow(updated) : null;
  }

  generateVaultTotp(
    id: string,
    nowMs = Date.now(),
  ): { code: string; remainingSeconds: number; period: number } | null {
    const row = this.#db.prepare("SELECT encrypted_totp_secret FROM vault_items WHERE id = ?").get(id) as
      | { encrypted_totp_secret?: string | null }
      | undefined;
    if (!row?.encrypted_totp_secret) return null;
    const rawSecret = this.tryDecryptSecret(row.encrypted_totp_secret);
    if (!rawSecret) return null;
    return computeTotpCode(rawSecret, nowMs);
  }

  getVaultSecret(id: string): { item: VaultItem; secret: string } | null {
    const row = this.#db.prepare("SELECT * FROM vault_items WHERE id = ?").get(id) as
      | VaultItemRow
      | undefined;
    if (!row) return null;
    const secret = this.tryDecryptSecret(row.encrypted_secret);
    if (secret === null) return null;
    return {
      item: mapVaultItemRow(row),
      secret,
    };
  }

  deleteVaultItem(id: string): boolean {
    return this.#db.prepare("DELETE FROM vault_items WHERE id = ?").run(id).changes > 0;
  }

  getVaultSecretByQuery(query: string, itemType?: VaultItem["itemType"], agentId?: string): string | null {
    if (!agentId) return null;
    const q = query.trim().toLowerCase();
    if (!q) return null;
    const candidates = this.listVaultItems().filter(
      (v) =>
        (!itemType || v.itemType === itemType) &&
        (v.allowedAgentIds.length === 0 || v.allowedAgentIds.includes(agentId)),
    );
    const exactMatch = candidates.find((v) => v.domain.toLowerCase() === q || v.label.toLowerCase() === q);
    const matched =
      exactMatch ??
      (q.length >= 3
        ? candidates.find((v) => v.domain.toLowerCase().includes(q) || v.label.toLowerCase().includes(q))
        : undefined);
    if (!matched) return null;
    return this.getVaultSecret(matched.id)?.secret ?? null;
  }

  getHostVaultSecretByQuery(query: string, itemType?: VaultItem["itemType"]): string | null {
    const q = query.trim().toLowerCase();
    if (!q) return null;
    const candidates = this.listVaultItems().filter((v) => !itemType || v.itemType === itemType);
    const exactMatch = candidates.find((v) => v.domain.toLowerCase() === q || v.label.toLowerCase() === q);
    const matched =
      exactMatch ??
      (q.length >= 3
        ? candidates.find((v) => v.domain.toLowerCase().includes(q) || v.label.toLowerCase().includes(q))
        : undefined);
    if (!matched) return null;
    return this.getVaultSecret(matched.id)?.secret ?? null;
  }

  // ---- Browser Proxies & Encrypted Connector Credentials ----

  listBrowserProxies(): BrowserProxy[] {
    const rows = this.#db
      .prepare("SELECT * FROM browser_proxies ORDER BY created_at DESC")
      .all() as unknown as BrowserProxyRow[];
    return rows.map(mapBrowserProxyRow);
  }

  createBrowserProxy(input: CreateBrowserProxyInput): BrowserProxy {
    const id = randomUUID();
    const now = nowIso();
    const passwordEncrypted = input.password ? this.encryptSecret(input.password) : null;
    this.#db
      .prepare(
        `INSERT INTO browser_proxies (id, name, scheme, host, port, username, password_encrypted, enabled, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.name,
        input.scheme,
        input.host,
        input.port,
        input.username?.trim() || null,
        passwordEncrypted,
        input.enabled ? 1 : 0,
        now,
      );
    const row = this.#db.prepare("SELECT * FROM browser_proxies WHERE id = ?").get(id) as
      | BrowserProxyRow
      | undefined;
    if (!row) throw new Error("Failed to create browser proxy");
    return mapBrowserProxyRow(row);
  }

  toggleBrowserProxy(id: string, enabled: boolean): BrowserProxy | null {
    this.#db.prepare("UPDATE browser_proxies SET enabled = ? WHERE id = ?").run(enabled ? 1 : 0, id);
    const row = this.#db.prepare("SELECT * FROM browser_proxies WHERE id = ?").get(id) as
      | BrowserProxyRow
      | undefined;
    return row ? mapBrowserProxyRow(row) : null;
  }

  deleteBrowserProxy(id: string): boolean {
    return this.#db.prepare("DELETE FROM browser_proxies WHERE id = ?").run(id).changes > 0;
  }

  getBrowserProxySecret(id: string): (BrowserProxy & { password: string | null }) | null {
    const row = this.#db.prepare("SELECT * FROM browser_proxies WHERE id = ?").get(id) as
      | BrowserProxyRow
      | undefined;
    if (!row) return null;
    return {
      ...mapBrowserProxyRow(row),
      password: row.password_encrypted ? this.tryDecryptSecret(row.password_encrypted) : null,
    };
  }

  saveConnectorConfig(connectorId: string, config: Record<string, unknown>): void {
    const encrypted = this.encryptSecret(JSON.stringify(config));
    this.#db
      .prepare(
        `INSERT INTO connector_credentials (connector_id, config_json_encrypted, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(connector_id) DO UPDATE SET
           config_json_encrypted = excluded.config_json_encrypted,
           updated_at = excluded.updated_at`,
      )
      .run(connectorId, encrypted, nowIso());
  }

  getConnectorConfig<T extends Record<string, unknown>>(connectorId: string): T | null {
    const row = this.#db
      .prepare("SELECT config_json_encrypted FROM connector_credentials WHERE connector_id = ?")
      .get(connectorId) as { config_json_encrypted: string } | undefined;
    if (!row) return null;
    try {
      const decrypted = this.tryDecryptSecret(row.config_json_encrypted);
      if (!decrypted) return null;
      return JSON.parse(decrypted) as T;
    } catch {
      return null;
    }
  }

  deleteConnectorConfig(connectorId: string): boolean {
    return (
      this.#db.prepare("DELETE FROM connector_credentials WHERE connector_id = ?").run(connectorId).changes >
      0
    );
  }
}
