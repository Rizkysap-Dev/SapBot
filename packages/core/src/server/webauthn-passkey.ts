import { createHash, createPublicKey, randomBytes, timingSafeEqual, verify } from "node:crypto";

export interface PasskeyChallengeRecord {
  challenge: string;
  kind: "register" | "login" | "unlock";
  rpId: string;
  userId: string | null;
  deviceId: string | null;
  expiresAt: number;
}

export interface VerifiedPasskeyRegistration {
  credentialId: string;
  publicKeyJwk: string;
  algorithm: number;
  signCount: number;
  userVerified: boolean;
}

export interface VerifiedPasskeyAssertion {
  signCount: number;
  userVerified: boolean;
}

const CHALLENGE_TTL_MS = 5 * 60_000;
const MAX_ACTIVE_CHALLENGES = 256;

export function base64UrlEncode(buf: Buffer | Uint8Array): string {
  return Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function base64UrlDecode(input: string): Buffer {
  const clean = input.trim().replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (clean.length % 4)) % 4;
  return Buffer.from(clean + "=".repeat(padLen), "base64");
}

function sha256(data: Buffer | Uint8Array | string): Buffer {
  return createHash("sha256").update(data).digest();
}

/**
 * Minimal, bounds-checked CBOR decoder covering WebAuthn attestation objects
 * and COSE public keys (major types 0, 1, 2, 3, 4, 5, 7).
 */
export function decodeCbor(buffer: Buffer, startOffset = 0): { value: unknown; nextOffset: number } {
  let offset = startOffset;

  function readByte(): number {
    if (offset >= buffer.length) {
      throw new Error("Unexpected end of CBOR data.");
    }
    const b = buffer[offset] ?? 0;
    offset += 1;
    return b;
  }

  function readUint(additional: number): number {
    if (additional < 24) return additional;
    if (additional === 24) return readByte();
    if (additional === 25) {
      if (offset + 2 > buffer.length) throw new Error("Unexpected end of CBOR uint16.");
      const v = buffer.readUInt16BE(offset);
      offset += 2;
      return v;
    }
    if (additional === 26) {
      if (offset + 4 > buffer.length) throw new Error("Unexpected end of CBOR uint32.");
      const v = buffer.readUInt32BE(offset);
      offset += 4;
      return v;
    }
    if (additional === 27) {
      if (offset + 8 > buffer.length) throw new Error("Unexpected end of CBOR uint64.");
      const v = Number(buffer.readBigUInt64BE(offset));
      offset += 8;
      return v;
    }
    throw new Error(`Unsupported CBOR length encoding (${additional}).`);
  }

  function readItem(depth: number): unknown {
    if (depth > 16) {
      throw new Error("CBOR nesting depth limit exceeded.");
    }
    const initial = readByte();
    const major = initial >> 5;
    const additional = initial & 0x1f;

    if (major === 0) {
      return readUint(additional);
    }
    if (major === 1) {
      return -1 - readUint(additional);
    }
    if (major === 2) {
      const len = readUint(additional);
      if (offset + len > buffer.length) throw new Error("CBOR byte string exceeds buffer.");
      const slice = buffer.subarray(offset, offset + len);
      offset += len;
      return Buffer.from(slice);
    }
    if (major === 3) {
      const len = readUint(additional);
      if (offset + len > buffer.length) throw new Error("CBOR text string exceeds buffer.");
      const text = buffer.subarray(offset, offset + len).toString("utf8");
      offset += len;
      return text;
    }
    if (major === 4) {
      const len = readUint(additional);
      if (len > 1024) throw new Error("CBOR array exceeds safe limit.");
      const arr: unknown[] = [];
      for (let i = 0; i < len; i += 1) {
        arr.push(readItem(depth + 1));
      }
      return arr;
    }
    if (major === 5) {
      const len = readUint(additional);
      if (len > 256) throw new Error("CBOR map exceeds safe limit.");
      const map = new Map<unknown, unknown>();
      for (let i = 0; i < len; i += 1) {
        const key = readItem(depth + 1);
        const val = readItem(depth + 1);
        map.set(key, val);
      }
      return map;
    }
    if (major === 7) {
      if (additional === 20) return false;
      if (additional === 21) return true;
      if (additional === 22) return null;
      if (additional === 23) return undefined;
      throw new Error(`Unsupported CBOR simple value (${additional}).`);
    }
    throw new Error(`Unsupported CBOR major type (${major}).`);
  }

  const value = readItem(0);
  return { value, nextOffset: offset };
}

function coseMapToJwk(coseMap: Map<unknown, unknown>): { jwk: Record<string, string>; algorithm: number } {
  const kty = coseMap.get(1);
  const alg = coseMap.get(3);
  if (typeof alg !== "number") {
    throw new Error("COSE public key is missing numeric algorithm.");
  }

  // EC2 (P-256 / ES256)
  if (kty === 2 && alg === -7) {
    const crv = coseMap.get(-1);
    const x = coseMap.get(-2);
    const y = coseMap.get(-3);
    if (crv !== 1 || !Buffer.isBuffer(x) || !Buffer.isBuffer(y) || x.length !== 32 || y.length !== 32) {
      throw new Error("Invalid ES256 (P-256) COSE public key parameters.");
    }
    const jwk = {
      kty: "EC",
      crv: "P-256",
      x: base64UrlEncode(x),
      y: base64UrlEncode(y),
    };
    // Validate that Node crypto accepts the resulting JWK.
    createPublicKey({ key: jwk, format: "jwk" });
    return { jwk, algorithm: -7 };
  }

  // RSA (RS256)
  if (kty === 3 && alg === -257) {
    const n = coseMap.get(-1);
    const e = coseMap.get(-2);
    if (!Buffer.isBuffer(n) || !Buffer.isBuffer(e) || n.length < 256 || e.length === 0) {
      throw new Error("Invalid RS256 COSE public key parameters.");
    }
    const jwk = {
      kty: "RSA",
      n: base64UrlEncode(n),
      e: base64UrlEncode(e),
    };
    createPublicKey({ key: jwk, format: "jwk" });
    return { jwk, algorithm: -257 };
  }

  throw new Error(`Unsupported Passkey algorithm (${alg}). Only ES256 (-7) and RS256 (-257) are supported.`);
}

export function resolveWebAuthnRpId(options: {
  publicUrl?: string | null;
  hostHeader?: string | null;
}): string {
  const candidates = [options.publicUrl, options.hostHeader];
  for (const raw of candidates) {
    if (!raw?.trim()) continue;
    try {
      const normalized = raw.includes("://") ? raw.trim() : `https://${raw.trim()}`;
      const parsed = new URL(normalized);
      if (parsed.hostname) {
        return parsed.hostname.toLowerCase();
      }
    } catch {
      // Try next candidate
    }
  }
  return "localhost";
}

function isOriginAllowedForRpId(origin: string, rpId: string, expectedOrigin?: string | null): boolean {
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  if (expectedOrigin) {
    try {
      if (new URL(expectedOrigin).origin === parsed.origin) {
        return true;
      }
    } catch {
      // Fall through
    }
  }
  const host = parsed.hostname.toLowerCase();
  const isLoopback = host === "localhost" || host === "127.0.0.1";
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLoopback)) {
    return false;
  }
  return host === rpId || host.endsWith(`.${rpId}`);
}

function verifyClientDataJson(input: {
  clientDataJSONBase64Url: string;
  expectedType: "webauthn.create" | "webauthn.get";
  expectedChallenge: string;
  rpId: string;
  expectedOrigin?: string | null;
}): Buffer {
  const raw = base64UrlDecode(input.clientDataJSONBase64Url);
  let parsed: { type?: unknown; challenge?: unknown; origin?: unknown };
  try {
    parsed = JSON.parse(raw.toString("utf8")) as {
      type?: unknown;
      challenge?: unknown;
      origin?: unknown;
    };
  } catch {
    throw new Error("Invalid WebAuthn clientDataJSON.");
  }
  if (parsed.type !== input.expectedType) {
    throw new Error(`Unexpected WebAuthn ceremony type "${String(parsed.type)}".`);
  }
  if (typeof parsed.challenge !== "string") {
    throw new Error("Missing WebAuthn challenge.");
  }
  const presented = Buffer.from(parsed.challenge, "utf8");
  const expected = Buffer.from(input.expectedChallenge, "utf8");
  if (presented.length !== expected.length || !timingSafeEqual(presented, expected)) {
    throw new Error("WebAuthn challenge mismatch.");
  }
  if (
    typeof parsed.origin !== "string" ||
    !isOriginAllowedForRpId(parsed.origin, input.rpId, input.expectedOrigin)
  ) {
    throw new Error(`WebAuthn origin "${String(parsed.origin)}" is not allowed for RP "${input.rpId}".`);
  }
  return raw;
}

export function verifyPasskeyRegistration(input: {
  clientDataJSON: string;
  attestationObject: string;
  expectedChallenge: string;
  rpId: string;
  expectedOrigin?: string | null;
}): VerifiedPasskeyRegistration {
  verifyClientDataJson({
    clientDataJSONBase64Url: input.clientDataJSON,
    expectedType: "webauthn.create",
    expectedChallenge: input.expectedChallenge,
    rpId: input.rpId,
    expectedOrigin: input.expectedOrigin,
  });

  const attBuf = base64UrlDecode(input.attestationObject);
  const { value: attDecoded } = decodeCbor(attBuf, 0);
  if (!(attDecoded instanceof Map)) {
    throw new Error("Invalid WebAuthn attestationObject CBOR map.");
  }
  const authData = attDecoded.get("authData");
  if (!Buffer.isBuffer(authData) || authData.length < 55) {
    throw new Error("WebAuthn authenticator data is missing or truncated.");
  }

  const rpIdHash = authData.subarray(0, 32);
  const expectedRpIdHash = sha256(input.rpId);
  if (!timingSafeEqual(rpIdHash, expectedRpIdHash)) {
    throw new Error("WebAuthn rpIdHash mismatch.");
  }

  const flags = authData[32] ?? 0;
  const userPresent = (flags & 0x01) !== 0;
  const userVerified = (flags & 0x04) !== 0;
  const attestedCredDataIncluded = (flags & 0x40) !== 0;
  if (!userPresent) {
    throw new Error("WebAuthn user presence flag was not set.");
  }
  if (!attestedCredDataIncluded) {
    throw new Error("WebAuthn registration response did not include credential public key.");
  }

  const signCount = authData.readUInt32BE(33);
  // 37..53 = AAGUID (16 bytes), 53..55 = credentialIdLength (uint16 BE)
  const credIdLen = authData.readUInt16BE(53);
  const credIdEnd = 55 + credIdLen;
  if (credIdLen === 0 || credIdEnd >= authData.length) {
    throw new Error("Invalid WebAuthn credentialId length.");
  }
  const credentialIdBuf = authData.subarray(55, credIdEnd);
  const { value: coseKey } = decodeCbor(authData, credIdEnd);
  if (!(coseKey instanceof Map)) {
    throw new Error("Invalid COSE public key structure in attestation.");
  }
  const { jwk, algorithm } = coseMapToJwk(coseKey);

  return {
    credentialId: base64UrlEncode(credentialIdBuf),
    publicKeyJwk: JSON.stringify(jwk),
    algorithm,
    signCount,
    userVerified,
  };
}

export function verifyPasskeyAssertion(input: {
  clientDataJSON: string;
  authenticatorData: string;
  signature: string;
  publicKeyJwk: string;
  algorithm: number;
  storedSignCount: number;
  expectedChallenge: string;
  rpId: string;
  expectedOrigin?: string | null;
}): VerifiedPasskeyAssertion {
  const clientDataRaw = verifyClientDataJson({
    clientDataJSONBase64Url: input.clientDataJSON,
    expectedType: "webauthn.get",
    expectedChallenge: input.expectedChallenge,
    rpId: input.rpId,
    expectedOrigin: input.expectedOrigin,
  });

  const authData = base64UrlDecode(input.authenticatorData);
  if (authData.length < 37) {
    throw new Error("WebAuthn authenticatorData is truncated.");
  }
  const rpIdHash = authData.subarray(0, 32);
  const expectedRpIdHash = sha256(input.rpId);
  if (!timingSafeEqual(rpIdHash, expectedRpIdHash)) {
    throw new Error("WebAuthn rpIdHash mismatch.");
  }

  const flags = authData[32] ?? 0;
  const userPresent = (flags & 0x01) !== 0;
  const userVerified = (flags & 0x04) !== 0;
  if (!userPresent) {
    throw new Error("WebAuthn user presence flag was not set.");
  }

  const signCount = authData.readUInt32BE(33);
  if (input.storedSignCount > 0 && signCount > 0 && signCount <= input.storedSignCount) {
    throw new Error("WebAuthn authenticator signCount did not advance (possible cloned credential).");
  }

  let jwk: Record<string, string>;
  try {
    jwk = JSON.parse(input.publicKeyJwk) as Record<string, string>;
  } catch {
    throw new Error("Stored passkey public key is corrupted.");
  }
  const publicKey = createPublicKey({ key: jwk, format: "jwk" });
  const signatureBuf = base64UrlDecode(input.signature);
  const signedPayload = Buffer.concat([authData, sha256(clientDataRaw)]);

  if (input.algorithm !== -7 && input.algorithm !== -257) {
    throw new Error(`Unsupported Passkey algorithm (${input.algorithm}).`);
  }
  const verified = verify("sha256", signedPayload, publicKey, signatureBuf);
  if (!verified) {
    throw new Error("WebAuthn passkey signature verification failed.");
  }

  return {
    signCount,
    userVerified,
  };
}

export class PasskeyChallengeStore {
  readonly #challenges = new Map<string, PasskeyChallengeRecord>();

  create(input: {
    kind: "register" | "login" | "unlock";
    rpId: string;
    userId?: string | null;
    deviceId?: string | null;
  }): PasskeyChallengeRecord {
    const now = Date.now();
    this.#prune(now);
    if (this.#challenges.size >= MAX_ACTIVE_CHALLENGES) {
      const oldestKey = this.#challenges.keys().next().value;
      if (oldestKey) this.#challenges.delete(oldestKey);
    }
    const challenge = base64UrlEncode(randomBytes(32));
    const record: PasskeyChallengeRecord = {
      challenge,
      kind: input.kind,
      rpId: input.rpId,
      userId: input.userId ?? null,
      deviceId: input.deviceId ?? null,
      expiresAt: now + CHALLENGE_TTL_MS,
    };
    this.#challenges.set(challenge, record);
    return record;
  }

  consume(challenge: string, expectedKind: "register" | "login" | "unlock"): PasskeyChallengeRecord | null {
    const clean = challenge.trim();
    if (!clean) return null;
    const record = this.#challenges.get(clean);
    if (!record) return null;
    this.#challenges.delete(clean);
    if (record.expiresAt <= Date.now() || record.kind !== expectedKind) {
      return null;
    }
    return record;
  }

  clear(): void {
    this.#challenges.clear();
  }

  #prune(now: number): void {
    for (const [key, entry] of this.#challenges) {
      if (entry.expiresAt <= now) {
        this.#challenges.delete(key);
      }
    }
  }
}
