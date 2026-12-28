import { getRandomBytesAsync } from "expo-crypto";
import * as LocalAuthentication from "expo-local-authentication";
import { Platform } from "react-native";
import { deleteStorageItem, readStorageItemStrict, writeStorageItem } from "../storage";

const PIN_LOCK_STORAGE_KEY = "sapbot.mobile_app_pin.v1";
const BIOMETRIC_OPT_IN_STORAGE_KEY = "sapbot.mobile_biometric_unlock.v1";
const MIN_PIN_LENGTH = 4;
const MAX_PIN_LENGTH = 32;
export const SIX_DIGIT_PIN_REGEX = /^\d{6}$/;

/** Check whether a new or updated Security PIN uses the standard 6-digit numeric format. */
export function isValidSixDigitPin(pin: string): boolean {
  return SIX_DIGIT_PIN_REGEX.test(pin.trim());
}
const CURRENT_PIN_RECORD_VERSION = 3;
const PBKDF2_ITERATIONS_V3 = 20_000;
const LEGACY_V2_KDF_ROUNDS = 12_000;
const LEGACY_V1_KDF_ROUNDS = 5_000;

interface StoredPinRecord {
  version?: number;
  kdf?: "pbkdf2-hmac-sha256" | "legacy-sha256";
  iterations?: number;
  salt: string;
  hash: string;
  failedAttempts: number;
  lockedUntil: number;
}

export interface PinLockState {
  enabled: boolean;
  failedAttempts: number;
  lockedUntil: number;
}

export type PinLockErrorCode = "pin_locked" | "pin_empty" | "pin_wrong_locked" | "pin_wrong";

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98,
  0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8,
  0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819,
  0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
  0xc67178f2,
]);

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

function sha256CompressBlock(state: Uint32Array, block: Uint8Array, offset: number, w: Uint32Array): void {
  for (let i = 0; i < 16; i += 1) {
    const j = offset + i * 4;
    w[i] =
      (((block[j] ?? 0) << 24) |
        ((block[j + 1] ?? 0) << 16) |
        ((block[j + 2] ?? 0) << 8) |
        (block[j + 3] ?? 0)) >>>
      0;
  }
  for (let i = 16; i < 64; i += 1) {
    const w15 = w[i - 15] ?? 0;
    const w2 = w[i - 2] ?? 0;
    const w16 = w[i - 16] ?? 0;
    const w7 = w[i - 7] ?? 0;
    const s0 = rotr(w15, 7) ^ rotr(w15, 18) ^ (w15 >>> 3);
    const s1 = rotr(w2, 17) ^ rotr(w2, 19) ^ (w2 >>> 10);
    w[i] = (w16 + s0 + w7 + s1) >>> 0;
  }

  let a = state[0] ?? 0;
  let b = state[1] ?? 0;
  let c = state[2] ?? 0;
  let d = state[3] ?? 0;
  let e = state[4] ?? 0;
  let f = state[5] ?? 0;
  let g = state[6] ?? 0;
  let h = state[7] ?? 0;

  for (let i = 0; i < 64; i += 1) {
    const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
    const ch = (e & f) ^ (~e & g);
    const temp1 = (h + S1 + ch + (K[i] ?? 0) + (w[i] ?? 0)) >>> 0;
    const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
    const maj = (a & b) ^ (a & c) ^ (b & c);
    const temp2 = (S0 + maj) >>> 0;

    h = g;
    g = f;
    f = e;
    e = (d + temp1) >>> 0;
    d = c;
    c = b;
    b = a;
    a = (temp1 + temp2) >>> 0;
  }

  state[0] = ((state[0] ?? 0) + a) >>> 0;
  state[1] = ((state[1] ?? 0) + b) >>> 0;
  state[2] = ((state[2] ?? 0) + c) >>> 0;
  state[3] = ((state[3] ?? 0) + d) >>> 0;
  state[4] = ((state[4] ?? 0) + e) >>> 0;
  state[5] = ((state[5] ?? 0) + f) >>> 0;
  state[6] = ((state[6] ?? 0) + g) >>> 0;
  state[7] = ((state[7] ?? 0) + h) >>> 0;
}

const SHA256_IV = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]);

function sha256Bytes(input: Uint8Array): Uint8Array {
  const bitLen = input.length * 8;
  const paddedLen = Math.ceil((input.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(input, 0);
  padded[input.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const state = new Uint32Array(SHA256_IV);
  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    sha256CompressBlock(state, padded, offset, w);
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  for (let i = 0; i < 8; i += 1) {
    outView.setUint32(i * 4, state[i] ?? 0, false);
  }
  return out;
}

/**
 * Standard RFC 2104 / RFC 8018 PBKDF2-HMAC-SHA256 (32-byte derived key)
 * with precomputed HMAC inner/outer SHA-256 block state and periodic event-loop yield
 * so the React Native UI remains responsive on mobile devices.
 */
export async function derivePbkdf2HmacSha256Hex(
  password: string,
  salt: string,
  iterations = PBKDF2_ITERATIONS_V3,
): Promise<string> {
  const safeIterations = Math.max(1_000, Math.floor(iterations));
  const passwordBytes = utf8Bytes(password);
  const saltBytes = utf8Bytes(salt);

  const keyBlock = new Uint8Array(64);
  if (passwordBytes.length > 64) {
    keyBlock.set(sha256Bytes(passwordBytes), 0);
  } else {
    keyBlock.set(passwordBytes, 0);
  }

  const ipad = new Uint8Array(64);
  const opad = new Uint8Array(64);
  for (let i = 0; i < 64; i += 1) {
    const b = keyBlock[i] ?? 0;
    ipad[i] = b ^ 0x36;
    opad[i] = b ^ 0x5c;
  }

  const w = new Uint32Array(64);
  const innerBaseState = new Uint32Array(SHA256_IV);
  sha256CompressBlock(innerBaseState, ipad, 0, w);

  const outerBaseState = new Uint32Array(SHA256_IV);
  sha256CompressBlock(outerBaseState, opad, 0, w);

  // First iteration: HMAC(key, salt || INT_32_BE(1))
  const firstMsg = new Uint8Array(64 + saltBytes.length + 4);
  firstMsg.set(ipad, 0);
  firstMsg.set(saltBytes, 64);
  firstMsg[64 + saltBytes.length] = 0;
  firstMsg[64 + saltBytes.length + 1] = 0;
  firstMsg[64 + saltBytes.length + 2] = 0;
  firstMsg[64 + saltBytes.length + 3] = 1;
  const firstInnerDigest = sha256Bytes(firstMsg);

  const outerBlock = new Uint8Array(64);
  outerBlock.set(firstInnerDigest, 0);
  outerBlock[32] = 0x80;
  // Total length for outer hash is 64 (opad) + 32 (inner digest) = 96 bytes = 768 bits (0x0300)
  outerBlock[62] = 0x03;
  outerBlock[63] = 0x00;

  const workState = new Uint32Array(8);
  workState.set(outerBaseState);
  sha256CompressBlock(workState, outerBlock, 0, w);

  const u = new Uint32Array(workState);
  const dkWords = new Uint32Array(u);

  const innerBlock = new Uint8Array(64);
  innerBlock[32] = 0x80;
  innerBlock[62] = 0x03;
  innerBlock[63] = 0x00;
  const innerView = new DataView(innerBlock.buffer);
  const outerView = new DataView(outerBlock.buffer);

  for (let iter = 2; iter <= safeIterations; iter += 1) {
    if (iter % 2_500 === 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    for (let k = 0; k < 8; k += 1) {
      innerView.setUint32(k * 4, u[k] ?? 0, false);
    }
    workState.set(innerBaseState);
    sha256CompressBlock(workState, innerBlock, 0, w);

    for (let k = 0; k < 8; k += 1) {
      outerView.setUint32(k * 4, workState[k] ?? 0, false);
    }
    workState.set(outerBaseState);
    sha256CompressBlock(workState, outerBlock, 0, w);

    for (let k = 0; k < 8; k += 1) {
      const word = workState[k] ?? 0;
      u[k] = word;
      dkWords[k] = ((dkWords[k] ?? 0) ^ word) >>> 0;
    }
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  for (let k = 0; k < 8; k += 1) {
    outView.setUint32(k * 4, dkWords[k] ?? 0, false);
  }
  return bytesToHex(out);
}

function utf8Bytes(text: string): Uint8Array {
  const globalObj = globalThis as {
    TextEncoder?: new () => { encode: (value: string) => Uint8Array };
  };
  if (typeof globalObj.TextEncoder === "function") {
    return new globalObj.TextEncoder().encode(text);
  }
  const encoded = unescape(encodeURIComponent(text));
  const out = new Uint8Array(encoded.length);
  for (let i = 0; i < encoded.length; i += 1) {
    out[i] = encoded.charCodeAt(i);
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = "";
  for (let i = 0; i < bytes.length; i += 1) {
    hex += (bytes[i] ?? 0).toString(16).padStart(2, "0");
  }
  return hex;
}

async function generateSaltHex(byteLength = 16): Promise<string> {
  const bytes = new Uint8Array(byteLength);
  const globalObj = globalThis as {
    crypto?: { getRandomValues?: (arr: Uint8Array) => Uint8Array };
  };
  const cryptoObj = globalObj.crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === "function") {
    cryptoObj.getRandomValues(bytes);
    return bytesToHex(bytes);
  }
  const randomBytes = await getRandomBytesAsync(byteLength);
  return bytesToHex(randomBytes);
}

async function derivePinDigest(
  pin: string,
  salt: string,
  version = CURRENT_PIN_RECORD_VERSION,
  iterations = PBKDF2_ITERATIONS_V3,
): Promise<string> {
  if (version >= 3) {
    return derivePbkdf2HmacSha256Hex(`sapbot-pin-v3:${pin}`, salt, iterations);
  }
  const rounds = version >= 2 ? LEGACY_V2_KDF_ROUNDS : LEGACY_V1_KDF_ROUNDS;
  const seed = utf8Bytes(version >= 2 ? `sapbot-pin-v2:${salt}:${pin}` : `${salt}:${pin}`);
  let digest = sha256Bytes(seed);
  const saltBytes = utf8Bytes(salt);
  for (let i = 0; i < rounds; i += 1) {
    if (i > 0 && i % 600 === 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    const combined = new Uint8Array(digest.length + saltBytes.length);
    combined.set(digest, 0);
    combined.set(saltBytes, digest.length);
    digest = sha256Bytes(combined);
  }
  return bytesToHex(digest);
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

let pinOpQueue: Promise<unknown> = Promise.resolve();

function runSerialized<T>(fn: () => Promise<T>): Promise<T> {
  const task = pinOpQueue.then(fn, fn);
  pinOpQueue = task.then(
    () => undefined,
    () => undefined,
  );
  return task;
}

async function readRecord(): Promise<StoredPinRecord | null> {
  const raw = await readStorageItemStrict(PIN_LOCK_STORAGE_KEY);
  if (!raw) return null;
  let parsed: Partial<StoredPinRecord>;
  try {
    parsed = JSON.parse(raw) as Partial<StoredPinRecord>;
  } catch {
    throw new Error("Data kunci PIN di perangkat rusak dan tidak dapat dibaca.");
  }
  if (typeof parsed.salt === "string" && typeof parsed.hash === "string") {
    const failedAttempts =
      typeof parsed.failedAttempts === "number" && Number.isFinite(parsed.failedAttempts)
        ? Math.max(0, Math.floor(parsed.failedAttempts))
        : 0;
    const lockedUntil =
      typeof parsed.lockedUntil === "number" && Number.isFinite(parsed.lockedUntil)
        ? Math.max(0, parsed.lockedUntil)
        : 0;
    const version =
      typeof parsed.version === "number" && Number.isFinite(parsed.version) ? parsed.version : 1;
    const iterations =
      typeof parsed.iterations === "number" && Number.isFinite(parsed.iterations) && parsed.iterations >= 1000
        ? Math.floor(parsed.iterations)
        : PBKDF2_ITERATIONS_V3;
    const kdf = parsed.kdf === "pbkdf2-hmac-sha256" || version >= 3 ? "pbkdf2-hmac-sha256" : "legacy-sha256";
    return {
      version,
      kdf,
      iterations,
      salt: parsed.salt,
      hash: parsed.hash,
      failedAttempts,
      lockedUntil,
    };
  }
  throw new Error("Format kunci PIN di perangkat tidak valid.");
}

export async function loadPinLockState(): Promise<PinLockState> {
  const rec = await readRecord();
  if (!rec) {
    return { enabled: false, failedAttempts: 0, lockedUntil: 0 };
  }
  return {
    enabled: true,
    failedAttempts: rec.failedAttempts,
    lockedUntil: rec.lockedUntil,
  };
}

export async function isAppPinEnabled(): Promise<boolean> {
  const rec = await readRecord();
  return rec !== null;
}

export async function setAppPin(pin: string): Promise<void> {
  return runSerialized(async () => {
    const trimmed = pin.trim();
    if (trimmed.length < MIN_PIN_LENGTH || trimmed.length > MAX_PIN_LENGTH) {
      throw new Error(`PIN Aplikasi harus terdiri dari ${MIN_PIN_LENGTH} hingga ${MAX_PIN_LENGTH} karakter.`);
    }
    const salt = await generateSaltHex(16);
    const hash = await derivePinDigest(trimmed, salt, CURRENT_PIN_RECORD_VERSION, PBKDF2_ITERATIONS_V3);
    const record: StoredPinRecord = {
      version: CURRENT_PIN_RECORD_VERSION,
      kdf: "pbkdf2-hmac-sha256",
      iterations: PBKDF2_ITERATIONS_V3,
      salt,
      hash,
      failedAttempts: 0,
      lockedUntil: 0,
    };
    await writeStorageItem(PIN_LOCK_STORAGE_KEY, JSON.stringify(record));
  });
}

export async function disableAppPin(): Promise<void> {
  return runSerialized(async () => {
    await deleteStorageItem(PIN_LOCK_STORAGE_KEY);
    await deleteStorageItem(BIOMETRIC_OPT_IN_STORAGE_KEY).catch(() => {});
  });
}

/**
 * Keeps local App Screen Lock synchronized with the unified 6-digit Security PIN
 * whenever the user updates or resets their host PIN while App Screen Lock is enabled.
 */
export async function syncAppLockPinIfEnabled(pin: string): Promise<boolean> {
  const enabled = await isAppPinEnabled().catch(() => false);
  if (!enabled) return false;
  await setAppPin(pin);
  return true;
}

export interface BiometricAvailability {
  supported: boolean;
  enrolled: boolean;
  label: string;
}

export async function getBiometricUnlockAvailability(): Promise<BiometricAvailability> {
  if (Platform.OS === "web") {
    return { supported: false, enrolled: false, label: "Biometrics" };
  }
  try {
    const hasHardware = await LocalAuthentication.hasHardwareAsync();
    if (!hasHardware) {
      return { supported: false, enrolled: false, label: "Biometrics" };
    }
    const enrolled = await LocalAuthentication.isEnrolledAsync();
    const types = await LocalAuthentication.supportedAuthenticationTypesAsync().catch(
      () => [] as LocalAuthentication.AuthenticationType[],
    );
    const hasFace = types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION);
    const hasFinger = types.includes(LocalAuthentication.AuthenticationType.FINGERPRINT);
    const label =
      Platform.OS === "ios"
        ? hasFace
          ? "Face ID"
          : hasFinger
            ? "Touch ID"
            : "Biometrics"
        : hasFace
          ? "Face Unlock"
          : hasFinger
            ? "Fingerprint"
            : "Biometrics";
    return { supported: true, enrolled, label };
  } catch {
    return { supported: false, enrolled: false, label: "Biometrics" };
  }
}

export async function isBiometricUnlockEnabled(): Promise<boolean> {
  if (Platform.OS === "web") return false;
  try {
    const raw = await readStorageItemStrict(BIOMETRIC_OPT_IN_STORAGE_KEY);
    return raw?.trim() === "1";
  } catch {
    return false;
  }
}

export async function setBiometricUnlockEnabled(enabled: boolean): Promise<void> {
  if (Platform.OS === "web") return;
  if (!enabled) {
    await deleteStorageItem(BIOMETRIC_OPT_IN_STORAGE_KEY);
    return;
  }
  const avail = await getBiometricUnlockAvailability();
  if (!avail.supported || !avail.enrolled) {
    throw new Error("Biometric authentication is not enrolled on this device.");
  }
  await writeStorageItem(BIOMETRIC_OPT_IN_STORAGE_KEY, "1");
}

export async function authenticateBiometricUnlock(
  promptMessage = "Unlock SapBot Companion",
): Promise<{ ok: boolean; error?: string }> {
  if (Platform.OS === "web") {
    return { ok: false, error: "Biometric authentication is unavailable on web." };
  }
  try {
    const enabled = await isBiometricUnlockEnabled();
    const pinEnabled = await isAppPinEnabled();
    if (!enabled || !pinEnabled) {
      return { ok: false, error: "Biometric unlock is not enabled." };
    }
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage,
      disableDeviceFallback: false,
      cancelLabel: "Use App PIN",
    });
    if (result.success) {
      return { ok: true };
    }
    return { ok: false, error: result.error ?? "Biometric authentication canceled." };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Biometric authentication failed.",
    };
  }
}

export async function verifyAppPin(
  pin: string,
): Promise<
  { ok: true } | { ok: false; error: string; errorCode: PinLockErrorCode; retryAfterSeconds?: number }
> {
  return runSerialized(async () => {
    const rec = await readRecord();
    if (!rec) {
      return { ok: true };
    }

    const now = Date.now();
    if (rec.lockedUntil > now) {
      const retryAfterSeconds = Math.max(1, Math.ceil((rec.lockedUntil - now) / 1000));
      return {
        ok: false,
        errorCode: "pin_locked",
        retryAfterSeconds,
        error: `Terlalu banyak percobaan salah. Coba lagi dalam ${retryAfterSeconds} detik.`,
      };
    }

    const trimmed = pin.trim();
    if (!trimmed) {
      return { ok: false, errorCode: "pin_empty", error: "Masukkan PIN Aplikasi Anda." };
    }

    const version = rec.version ?? 1;
    const iterations = rec.iterations ?? PBKDF2_ITERATIONS_V3;
    const computed = await derivePinDigest(trimmed, rec.salt, version, iterations);
    if (!constantTimeEqual(computed, rec.hash)) {
      const nextFailures = rec.failedAttempts + 1;
      const cooldownMs =
        nextFailures >= 3 ? Math.min(300_000, 5_000 * 2 ** Math.min(6, nextFailures - 3)) : 0;
      const lockedUntil = cooldownMs > 0 ? now + cooldownMs : 0;
      await writeStorageItem(
        PIN_LOCK_STORAGE_KEY,
        JSON.stringify({
          ...rec,
          failedAttempts: nextFailures,
          lockedUntil,
        }),
      );
      if (lockedUntil > now) {
        const retryAfterSeconds = Math.max(1, Math.ceil(cooldownMs / 1000));
        return {
          ok: false,
          errorCode: "pin_wrong_locked",
          retryAfterSeconds,
          error: `PIN Aplikasi salah. Terkunci selama ${retryAfterSeconds} detik.`,
        };
      }
      return { ok: false, errorCode: "pin_wrong", error: "PIN Aplikasi salah." };
    }

    const needsUpgrade = version < CURRENT_PIN_RECORD_VERSION || rec.kdf !== "pbkdf2-hmac-sha256";
    if (rec.failedAttempts !== 0 || rec.lockedUntil !== 0 || needsUpgrade) {
      const nextSalt = needsUpgrade ? await generateSaltHex(16) : rec.salt;
      const nextHash = needsUpgrade
        ? await derivePinDigest(trimmed, nextSalt, CURRENT_PIN_RECORD_VERSION, PBKDF2_ITERATIONS_V3)
        : rec.hash;
      await writeStorageItem(
        PIN_LOCK_STORAGE_KEY,
        JSON.stringify({
          version: CURRENT_PIN_RECORD_VERSION,
          kdf: "pbkdf2-hmac-sha256",
          iterations: PBKDF2_ITERATIONS_V3,
          salt: nextSalt,
          hash: nextHash,
          failedAttempts: 0,
          lockedUntil: 0,
        }),
      );
    }
    return { ok: true };
  });
}

const REMOTE_ADMIN_PIN_BIOMETRIC_PREFIX = "sapbot.mobile_remote_admin_pin.v1.";

function remoteAdminPinStorageKey(hostKey: string): string {
  const clean = hostKey.trim() || "default";
  const safe = clean.replace(/[^a-zA-Z0-9._-]/g, "_");
  return `${REMOTE_ADMIN_PIN_BIOMETRIC_PREFIX}${safe}`;
}

export async function hasBiometricRemoteAdminPin(hostKey: string): Promise<boolean> {
  if (!hostKey.trim()) return false;
  try {
    const raw = await readStorageItemStrict(remoteAdminPinStorageKey(hostKey));
    if (!raw) return false;
    const parsed = JSON.parse(raw) as { pin?: unknown };
    return typeof parsed?.pin === "string" && parsed.pin.trim().length >= MIN_PIN_LENGTH;
  } catch {
    return false;
  }
}

export async function saveBiometricRemoteAdminPin(hostKey: string, pin: string): Promise<void> {
  const cleanHost = hostKey.trim();
  const cleanPin = pin.trim();
  if (!cleanHost) {
    throw new Error("Host identifier is required to store biometric Admin PIN.");
  }
  if (cleanPin.length < MIN_PIN_LENGTH || cleanPin.length > 32) {
    throw new Error("Admin PIN must be 4 to 32 characters.");
  }
  const avail = await getBiometricUnlockAvailability();
  if (!avail.supported || !avail.enrolled) {
    throw new Error("Biometric authentication is not enrolled on this device.");
  }
  await writeStorageItem(
    remoteAdminPinStorageKey(cleanHost),
    JSON.stringify({ pin: cleanPin, updatedAt: new Date().toISOString() }),
  );
}

export async function clearBiometricRemoteAdminPin(hostKey: string): Promise<void> {
  if (!hostKey.trim()) return;
  await deleteStorageItem(remoteAdminPinStorageKey(hostKey));
}

export async function unlockBiometricRemoteAdminPin(
  hostKey: string,
  promptMessage = "Unlock Remote Admin PIN",
): Promise<{ ok: true; pin: string } | { ok: false; error: string }> {
  if (Platform.OS === "web") {
    return { ok: false, error: "Biometric authentication is unavailable on web." };
  }
  if (!hostKey.trim()) {
    return { ok: false, error: "Host identifier missing." };
  }
  let storedPin = "";
  try {
    const raw = await readStorageItemStrict(remoteAdminPinStorageKey(hostKey));
    if (!raw) {
      return { ok: false, error: "No biometric Remote Admin PIN stored for this host." };
    }
    const parsed = JSON.parse(raw) as { pin?: unknown };
    if (typeof parsed?.pin !== "string" || parsed.pin.trim().length < MIN_PIN_LENGTH) {
      return { ok: false, error: "Stored Remote Admin PIN record is invalid." };
    }
    storedPin = parsed.pin.trim();
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Unable to read encrypted Remote Admin PIN.",
    };
  }
  try {
    const avail = await getBiometricUnlockAvailability();
    if (!avail.supported || !avail.enrolled) {
      return { ok: false, error: "Biometric authentication is unavailable or not enrolled." };
    }
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage,
      disableDeviceFallback: false,
      cancelLabel: "Use Admin PIN",
    });
    if (result.success) {
      return { ok: true, pin: storedPin };
    }
    return { ok: false, error: result.error ?? "Biometric authentication canceled." };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Biometric authentication failed.",
    };
  }
}
