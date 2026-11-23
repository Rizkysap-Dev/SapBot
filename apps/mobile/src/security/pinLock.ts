import { getRandomBytesAsync } from "expo-crypto";
import { deleteStorageItem, readStorageItemStrict, writeStorageItem } from "../storage";

const PIN_LOCK_STORAGE_KEY = "sapbot.mobile_app_pin.v1";
const MIN_PIN_LENGTH = 4;
const MAX_PIN_LENGTH = 12;
const KDF_ROUNDS = 12_000;
const LEGACY_KDF_ROUNDS = 5_000;

interface StoredPinRecord {
  version?: number;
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

function sha256Bytes(input: Uint8Array): Uint8Array {
  const bitLen = input.length * 8;
  const paddedLen = Math.ceil((input.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(input, 0);
  padded[input.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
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

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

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

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return out;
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

async function derivePinDigest(pin: string, salt: string, version = 2): Promise<string> {
  const rounds = version >= 2 ? KDF_ROUNDS : LEGACY_KDF_ROUNDS;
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
    return {
      version,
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
    const hash = await derivePinDigest(trimmed, salt, 2);
    const record: StoredPinRecord = {
      version: 2,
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
  });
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
    const computed = await derivePinDigest(trimmed, rec.salt, version);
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

    if (rec.failedAttempts !== 0 || rec.lockedUntil !== 0 || version < 2) {
      const nextSalt = version < 2 ? await generateSaltHex(16) : rec.salt;
      const nextHash = version < 2 ? await derivePinDigest(trimmed, nextSalt, 2) : rec.hash;
      await writeStorageItem(
        PIN_LOCK_STORAGE_KEY,
        JSON.stringify({
          version: 2,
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
