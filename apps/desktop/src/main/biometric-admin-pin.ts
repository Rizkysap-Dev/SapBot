import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import * as electron from "electron";

const MIN_ADMIN_PIN_LEN = 4;
const MAX_ADMIN_PIN_LEN = 32;
const MAX_MAC_PASSWORD_FAILURES = 5;
const MAC_PASSWORD_COOLDOWN_MS = 60_000;

export interface StoredBiometricPinEntry {
  enc?: string;
  plain?: string;
  updatedAt: string;
}

interface PersistedBiometricPinFile {
  version: 1;
  entries: Record<string, StoredBiometricPinEntry>;
}

export interface BiometricAdminPinStatus {
  supported: boolean;
  touchIdAvailable: boolean;
  macPasswordAvailable: boolean;
  safeStorageAvailable: boolean;
  hasStoredPin: boolean;
}

export type BiometricUnlockMethod = "touchid" | "mac-password";

export type BiometricUnlockResult =
  | { ok: true; pin: string }
  | {
      ok: false;
      errorCode:
        | "unsupported"
        | "not_configured"
        | "touchid_unavailable"
        | "touchid_failed"
        | "mac_password_empty"
        | "mac_password_wrong"
        | "rate_limited"
        | "decrypt_failed";
      error: string;
      retryAfterSeconds?: number;
    };

export interface BiometricAuthDeps {
  platform: string;
  username: string;
  isSafeStorageAvailable: () => boolean;
  encryptString: (plaintext: string) => Buffer;
  decryptString: (encrypted: Buffer) => string;
  canPromptTouchID: () => boolean;
  promptTouchID: (reason: string) => Promise<void>;
  verifyMacPassword: (username: string, password: string) => Promise<boolean>;
  allowPlaintextFallback?: boolean;
  now?: () => number;
}

function canFallbackToPlaintextForTests(): boolean {
  if (process.env.SAPBOT_REQUIRE_SECURE_STORAGE === "1") {
    return false;
  }
  return (
    process.env.SAPBOT_ALLOW_PLAINTEXT_SECRETS === "1" ||
    process.env.SAPBOT_HEADLESS_SMOKE === "1" ||
    process.env.SAPBOT_WINDOW_SMOKE === "1" ||
    !process.versions.electron
  );
}

async function verifyMacOsLoginPassword(username: string, password: string): Promise<boolean> {
  if (process.platform !== "darwin") return false;
  const cleanUser = username.trim();
  if (!cleanUser || !password) return false;
  const jxaScript = [
    'ObjC.import("OpenDirectory");',
    'ObjC.import("Foundation");',
    'const user = $.NSProcessInfo.processInfo.environment.objectForKey("SAPBOT_AUTH_USER").js;',
    "const data = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;",
    "const pw = $.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding).js;",
    "const session = $.ODSession.defaultSession;",
    "const node = $.ODNode.nodeWithSessionTypeError(session, $.kODNodeTypeLocalNodes, null);",
    "const rec = node.recordWithRecordTypeNameAttributesError($.kODRecordTypeUsers, user, null, null);",
    'Boolean(rec && rec.verifyPasswordError(pw, null)) ? "OK" : "FAIL";',
  ].join("\n");
  return await new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(ok);
    };
    const child = spawn("/usr/bin/osascript", ["-l", "JavaScript", "-e", jxaScript], {
      stdio: ["pipe", "pipe", "ignore"],
      env: { ...process.env, SAPBOT_AUTH_USER: cleanUser },
    });
    let stdout = "";
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        // Ignore race
      }
      finish(false);
    }, 5_000);
    timer.unref?.();
    child.stdout?.on("data", (chunk: Buffer | string) => {
      stdout += chunk.toString();
    });
    child.on("error", () => finish(false));
    child.on("close", (code) => {
      finish(code === 0 && stdout.trim() === "OK");
    });
    try {
      child.stdin?.end(password, "utf8");
    } catch {
      finish(false);
    }
  });
}

function resolveDefaultDeps(): BiometricAuthDeps {
  let username = "";
  try {
    username = os.userInfo().username;
  } catch {
    username = process.env.USER?.trim() ?? "";
  }
  return {
    platform: process.platform,
    username,
    isSafeStorageAvailable: () => {
      try {
        return Boolean(electron.safeStorage?.isEncryptionAvailable?.());
      } catch {
        return false;
      }
    },
    encryptString: (plaintext: string) => electron.safeStorage.encryptString(plaintext),
    decryptString: (encrypted: Buffer) => electron.safeStorage.decryptString(encrypted),
    canPromptTouchID: () => {
      if (process.platform !== "darwin") return false;
      try {
        return Boolean(electron.systemPreferences?.canPromptTouchID?.());
      } catch {
        return false;
      }
    },
    promptTouchID: async (reason: string) => {
      await electron.systemPreferences.promptTouchID(reason);
    },
    verifyMacPassword: verifyMacOsLoginPassword,
    allowPlaintextFallback: canFallbackToPlaintextForTests(),
    now: () => Date.now(),
  };
}

function normalizeTargetId(rawTargetId?: string): string {
  const clean = rawTargetId?.trim() || "local";
  if (clean.length > 128 || /[/\\\r\n\0]/.test(clean)) {
    throw new Error("Invalid Admin PIN biometric target identifier.");
  }
  return clean;
}

/**
 * Encrypted, OS-gated vault storing optional copies of Remote/Local Admin PINs
 * behind Electron Keychain (safeStorage) + macOS Touch ID / login password.
 * Never returns the plaintext PIN unless local authentication succeeds.
 */
export class BiometricAdminPinStore {
  readonly #filePath: string;
  readonly #deps: BiometricAuthDeps;
  #data: PersistedBiometricPinFile;
  #macPasswordFailures = 0;
  #macPasswordLockedUntil = 0;

  constructor(dataDir: string, deps?: Partial<BiometricAuthDeps>) {
    this.#filePath = path.join(dataDir, "admin-pin-biometric.json");
    this.#deps = { ...resolveDefaultDeps(), ...deps };
    this.#data = this.#load();
  }

  #load(): PersistedBiometricPinFile {
    try {
      if (!existsSync(this.#filePath)) {
        return { version: 1, entries: {} };
      }
      const parsed = JSON.parse(readFileSync(this.#filePath, "utf8")) as Partial<PersistedBiometricPinFile>;
      if (parsed?.entries && typeof parsed.entries === "object") {
        return { version: 1, entries: { ...parsed.entries } };
      }
    } catch {
      // Corrupt or unreadable file falls back cleanly to empty state (fail-closed)
    }
    return { version: 1, entries: {} };
  }

  #save(): void {
    const dir = path.dirname(this.#filePath);
    mkdirSync(dir, { recursive: true });
    const tmpPath = `${this.#filePath}.${process.pid}.tmp`;
    writeFileSync(tmpPath, JSON.stringify(this.#data, null, 2), { mode: 0o600 });
    renameSync(tmpPath, this.#filePath);
    try {
      chmodSync(this.#filePath, 0o600);
    } catch {
      // Best-effort permission lock on Unix hosts
    }
  }

  #canProtectSecrets(): boolean {
    return this.#deps.isSafeStorageAvailable() || Boolean(this.#deps.allowPlaintextFallback);
  }

  getCapability(): Omit<BiometricAdminPinStatus, "hasStoredPin"> {
    const isDarwin = this.#deps.platform === "darwin";
    const safeStorageAvailable = this.#deps.isSafeStorageAvailable();
    const touchIdAvailable = isDarwin && this.#deps.canPromptTouchID();
    const macPasswordAvailable = isDarwin && Boolean(this.#deps.username.trim());
    const canProtect = safeStorageAvailable || Boolean(this.#deps.allowPlaintextFallback);
    const supported = isDarwin && canProtect && (touchIdAvailable || macPasswordAvailable);
    return {
      supported,
      touchIdAvailable,
      macPasswordAvailable,
      safeStorageAvailable,
    };
  }

  getStatus(rawTargetId?: string): BiometricAdminPinStatus {
    const targetId = normalizeTargetId(rawTargetId);
    const cap = this.getCapability();
    const entry = this.#data.entries[targetId];
    const hasStoredPin = Boolean(entry && (entry.enc || (entry.plain && this.#deps.allowPlaintextFallback)));
    return {
      ...cap,
      hasStoredPin,
    };
  }

  savePin(rawTargetId: string | undefined, rawPin: string): BiometricAdminPinStatus {
    const targetId = normalizeTargetId(rawTargetId);
    const pin = rawPin.trim();
    if (pin.length < MIN_ADMIN_PIN_LEN || pin.length > MAX_ADMIN_PIN_LEN) {
      throw new Error(`Admin PIN must be ${MIN_ADMIN_PIN_LEN}-${MAX_ADMIN_PIN_LEN} characters.`);
    }
    if (!this.#canProtectSecrets()) {
      throw new Error(
        "OS Keychain / safeStorage is unavailable; cannot save encrypted Admin PIN for biometric unlock.",
      );
    }

    let entry: StoredBiometricPinEntry;
    if (this.#deps.isSafeStorageAvailable()) {
      entry = {
        enc: this.#deps.encryptString(pin).toString("base64"),
        updatedAt: new Date().toISOString(),
      };
    } else {
      entry = {
        plain: pin,
        updatedAt: new Date().toISOString(),
      };
    }
    this.#data.entries[targetId] = entry;
    this.#save();
    return this.getStatus(targetId);
  }

  clearPin(rawTargetId?: string): BiometricAdminPinStatus {
    const targetId = normalizeTargetId(rawTargetId);
    if (targetId in this.#data.entries) {
      delete this.#data.entries[targetId];
      this.#save();
    }
    return this.getStatus(targetId);
  }

  async unlockPin(input: {
    targetId?: string;
    method?: BiometricUnlockMethod;
    reason?: string;
    macPassword?: string;
  }): Promise<BiometricUnlockResult> {
    const status = this.getStatus(input.targetId);
    if (!status.supported) {
      return {
        ok: false,
        errorCode: "unsupported",
        error: "Biometric or macOS Keychain Admin PIN unlock is unavailable on this host.",
      };
    }
    if (!status.hasStoredPin) {
      return {
        ok: false,
        errorCode: "not_configured",
        error: "No saved Admin PIN for Touch ID / Mac password unlock on this server profile.",
      };
    }

    const method: BiometricUnlockMethod =
      input.method ?? (status.touchIdAvailable ? "touchid" : "mac-password");

    if (method === "touchid") {
      if (!status.touchIdAvailable) {
        return {
          ok: false,
          errorCode: "touchid_unavailable",
          error: "Touch ID is not available on this Mac. Use your Mac login password instead.",
        };
      }
      try {
        await this.#deps.promptTouchID(input.reason?.trim() || "unlock SapBot Admin PIN");
      } catch (err) {
        return {
          ok: false,
          errorCode: "touchid_failed",
          error:
            err instanceof Error && err.message
              ? err.message
              : "Touch ID verification failed or was canceled.",
        };
      }
      this.#macPasswordFailures = 0;
      this.#macPasswordLockedUntil = 0;
    } else {
      const now = this.#deps.now ? this.#deps.now() : Date.now();
      if (this.#macPasswordLockedUntil > now) {
        const retryAfterSeconds = Math.max(1, Math.ceil((this.#macPasswordLockedUntil - now) / 1000));
        return {
          ok: false,
          errorCode: "rate_limited",
          retryAfterSeconds,
          error: `Too many incorrect Mac password attempts. Try again in ${retryAfterSeconds}s.`,
        };
      }
      if (this.#macPasswordLockedUntil > 0 && now >= this.#macPasswordLockedUntil) {
        this.#macPasswordFailures = 0;
        this.#macPasswordLockedUntil = 0;
      }
      const password = input.macPassword ?? "";
      if (!password) {
        return {
          ok: false,
          errorCode: "mac_password_empty",
          error: "Enter your Mac login password.",
        };
      }
      const verified = await this.#deps.verifyMacPassword(this.#deps.username, password);
      if (!verified) {
        this.#macPasswordFailures += 1;
        if (this.#macPasswordFailures >= MAX_MAC_PASSWORD_FAILURES) {
          this.#macPasswordLockedUntil = now + MAC_PASSWORD_COOLDOWN_MS;
          const retryAfterSeconds = Math.ceil(MAC_PASSWORD_COOLDOWN_MS / 1000);
          return {
            ok: false,
            errorCode: "rate_limited",
            retryAfterSeconds,
            error: `Incorrect Mac login password. Locked for ${retryAfterSeconds}s.`,
          };
        }
        return {
          ok: false,
          errorCode: "mac_password_wrong",
          error: "Incorrect Mac login password.",
        };
      }
      this.#macPasswordFailures = 0;
      this.#macPasswordLockedUntil = 0;
    }

    const targetId = normalizeTargetId(input.targetId);
    const entry = this.#data.entries[targetId];
    if (!entry) {
      return {
        ok: false,
        errorCode: "not_configured",
        error: "Stored biometric Admin PIN is no longer available.",
      };
    }

    let decrypted: string | null = null;
    if (entry.enc && this.#deps.isSafeStorageAvailable()) {
      try {
        decrypted = this.#deps.decryptString(Buffer.from(entry.enc, "base64")).trim() || null;
      } catch {
        decrypted = null;
      }
    } else if (entry.plain && this.#deps.allowPlaintextFallback) {
      decrypted = entry.plain.trim() || null;
    }

    if (!decrypted) {
      return {
        ok: false,
        errorCode: "decrypt_failed",
        error:
          "Failed to decrypt Admin PIN from OS Keychain. Enter the Admin PIN manually once to refresh it.",
      };
    }

    return { ok: true, pin: decrypted };
  }
}
