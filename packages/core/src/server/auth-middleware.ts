import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AdminActionTier, AdminUnlockStatus, SecurityComfortLevel } from "@sapbot/contracts";
import type { SapBotOrchestrator } from "../runtime/orchestrator.js";
import { TaskPool } from "../runtime/resource-guards.js";
import {
  ADMIN_PIN_MAX_LENGTH,
  ADMIN_PIN_MIN_LENGTH,
  BRIDGE_ADMIN_PIN_HASH_KEY,
  BRIDGE_TOKEN_KEY,
  checkLockoutRateLimit,
  getClientIp,
  hashAdminPin,
  isPrivateOrLoopbackIp,
  isTrustedMobileWebOrigin,
  type LockoutEntry,
  pruneRateMap,
  type RateLimitDecision,
  tokensEqual,
  verifyStoredAdminPin,
  writeJson,
} from "./http-helpers.js";
import { PasskeyChallengeStore } from "./webauthn-passkey.js";

export const WS_TICKET_TTL_MS = 30_000;
export const MAX_WS_TICKETS = 256;
export const MAX_WS_TICKETS_PER_OWNER = 16;

export interface BridgeAuthContext {
  kind: "master" | "device";
  deviceId: string | null;
  userId: string | null;
}

export type AdminPinCheckResult =
  | { ok: true }
  | { ok: false; status: 403 | 429; error: string; retryAfterSeconds?: number };

export interface RequireAdminPinOptions {
  tier?: AdminActionTier;
}

export type AdminUnlockResult =
  | { ok: true; statusData: AdminUnlockStatus }
  | { ok: false; status: 403 | 429; error: string; retryAfterSeconds?: number };

interface AdminUnlockSessionEntry {
  unlockedAt: number;
  expiresAt: number;
  actorLabel: string;
  deviceId: string | null;
}

export interface AuthMiddlewareOptions {
  orchestrator: SapBotOrchestrator;
  mode: "local" | "vps";
  publicUrl: string | null;
  publicOrigin: string | null;
  trustProxy: boolean;
}

/**
 * Encapsulates bridge token management, device/master auth resolution,
 * Remote Admin PIN verification, WS ticket lifecycle, and brute-force rate limiting.
 */
export class BridgeAuthMiddleware {
  private readonly orchestrator: SapBotOrchestrator;
  private readonly mode: "local" | "vps";
  private readonly publicUrl: string | null;
  private readonly publicOrigin: string | null;
  private readonly trustProxy: boolean;

  private readonly wsTickets = new Map<
    string,
    { auth: BridgeAuthContext; ownerKey: string; expiresAt: number }
  >();
  private readonly adminUnlockSessions = new Map<string, AdminUnlockSessionEntry>();
  private readonly criticalPasskeyProofs = new Map<
    string,
    { sessionKey: string; deviceId: string | null; passkeyLabel: string; expiresAt: number }
  >();
  readonly passkeyChallenges = new PasskeyChallengeStore();
  private readonly bearerFailuresByIp = new Map<string, LockoutEntry>();
  private readonly loginFailuresByIp = new Map<string, LockoutEntry>();
  private loginGlobalFailures: LockoutEntry = { count: 0, lockedUntil: 0 };
  private readonly adminPinFailuresByIp = new Map<string, LockoutEntry>();
  private adminPinGlobalFailures: LockoutEntry = { count: 0, lockedUntil: 0 };
  private readonly webhookHitsByKey = new Map<string, { count: number; resetAt: number }>();

  constructor(options: AuthMiddlewareOptions) {
    this.orchestrator = options.orchestrator;
    this.mode = options.mode;
    this.publicUrl = options.publicUrl;
    this.publicOrigin = options.publicOrigin;
    this.trustProxy = options.trustProxy;
  }

  getClientIp(req: IncomingMessage): string {
    return getClientIp(req, this.trustProxy);
  }

  getToken(): string {
    const existing = this.orchestrator.db.getSetting(BRIDGE_TOKEN_KEY);
    if (existing && existing.length >= 32) {
      return existing;
    }
    const generated = randomBytes(32).toString("hex");
    this.orchestrator.db.setSetting(BRIDGE_TOKEN_KEY, generated);
    return generated;
  }

  rotateTokenSecret(): string {
    const fresh = randomBytes(32).toString("hex");
    this.orchestrator.db.setSetting(BRIDGE_TOKEN_KEY, fresh);
    this.clearAllAdminSessions();
    return fresh;
  }

  hasAdminPin(): boolean {
    const raw = this.orchestrator.db.getSetting(BRIDGE_ADMIN_PIN_HASH_KEY);
    return Boolean(raw && raw.trim().length > 0);
  }

  getSecurityComfortLevel(): SecurityComfortLevel {
    return this.orchestrator.getServerSettings().securityComfortLevel ?? "comfortable";
  }

  getAdminUnlockTtlMinutes(): number {
    const ttl = this.orchestrator.getServerSettings().adminUnlockTtlMinutes;
    return typeof ttl === "number" && Number.isFinite(ttl)
      ? Math.max(0, Math.min(1440, Math.floor(ttl)))
      : 30;
  }

  setAdminPin(pin: string): void {
    const trimmed = pin.trim();
    if (trimmed.length < ADMIN_PIN_MIN_LENGTH || trimmed.length > ADMIN_PIN_MAX_LENGTH) {
      throw new Error(
        `Remote Admin PIN must be between ${ADMIN_PIN_MIN_LENGTH} and ${ADMIN_PIN_MAX_LENGTH} characters.`,
      );
    }
    this.orchestrator.db.setSetting(BRIDGE_ADMIN_PIN_HASH_KEY, hashAdminPin(trimmed));
    this.adminPinFailuresByIp.clear();
    this.adminPinGlobalFailures = { count: 0, lockedUntil: 0 };
    this.clearAllAdminSessions();
    const hostLabel = this.mode === "vps" ? "VPS" : "host Mac";
    this.orchestrator.db.appendAuditLog({
      actor: "Owner",
      category: "security",
      action: "Set Remote Admin PIN",
      detail: `Configured or updated Remote Admin PIN on ${hostLabel}.`,
    });
  }

  clearAdminPin(): void {
    this.orchestrator.db.setSetting(BRIDGE_ADMIN_PIN_HASH_KEY, "");
    this.adminPinFailuresByIp.clear();
    this.adminPinGlobalFailures = { count: 0, lockedUntil: 0 };
    this.clearAllAdminSessions();
    const hostLabel = this.mode === "vps" ? "VPS" : "host Mac";
    this.orchestrator.db.appendAuditLog({
      actor: "Owner",
      category: "security",
      action: "Clear Remote Admin PIN",
      detail: `Cleared Remote Admin PIN on ${hostLabel} (privileged remote actions disabled).`,
    });
  }

  hasValidBootstrapPairingToken(req: IncomingMessage, bodyPairingToken?: string): boolean {
    const candidate = this.extractBearerToken(req, false) ?? bodyPairingToken?.trim() ?? null;
    if (!candidate) return false;
    return tokensEqual(candidate, this.getToken());
  }

  isTrustedWsOrigin(rawOrigin: string | undefined): boolean {
    if (!rawOrigin) return true;
    const clean = rawOrigin.trim();
    if (!clean) return true;
    if (isTrustedMobileWebOrigin(clean)) return true;
    if (this.publicOrigin && clean === this.publicOrigin) return true;
    if (clean === "capacitor://localhost" || clean === "ionic://localhost") return true;
    return false;
  }

  isNetworkRouteAllowed(req: IncomingMessage): boolean {
    if (this.publicUrl) {
      return true;
    }
    const routeMode = this.orchestrator.getPersonalSettings().mobileNetworkRoute;
    if (routeMode === "direct-all") {
      return true;
    }
    return isPrivateOrLoopbackIp(this.getClientIp(req));
  }

  extractBearerToken(req: IncomingMessage, allowQueryToken = false): string | null {
    const authHeader = req.headers.authorization;
    const bearerMatch = typeof authHeader === "string" ? authHeader.match(/^Bearer\s+(.+)$/i) : null;
    if (bearerMatch?.[1]) {
      return bearerMatch[1].trim();
    }
    if (!allowQueryToken) {
      return null;
    }
    try {
      const reqUrl = new URL(req.url ?? "/", "http://localhost");
      const queryToken = reqUrl.searchParams.get("token");
      return queryToken?.trim() || null;
    } catch {
      return null;
    }
  }

  resolveAuthContext(presentedToken: string | null, clientIp: string): BridgeAuthContext | null {
    const clean = presentedToken?.trim();
    if (!clean) return null;
    if (tokensEqual(clean, this.getToken())) {
      return { kind: "master", deviceId: null, userId: null };
    }
    const deviceSession = this.orchestrator.db.authenticateDeviceToken(clean, clientIp);
    if (deviceSession) {
      return { kind: "device", deviceId: deviceSession.device.id, userId: deviceSession.userId };
    }
    return null;
  }

  canAttachAsMacNode(authCtx: BridgeAuthContext | null): boolean {
    if (!authCtx) return false;
    if (authCtx.kind === "master") return true;
    if (!authCtx.deviceId) return false;
    const device = this.orchestrator.db.listAuthDevices().find((d) => d.id === authCtx.deviceId);
    if (device?.status !== "active") return false;
    const platform = (device.platform ?? "").trim().toLowerCase();
    return platform === "darwin" || platform === "macos";
  }

  checkBearerRateLimit(req: IncomingMessage): RateLimitDecision {
    return checkLockoutRateLimit(this.bearerFailuresByIp, this.getClientIp(req));
  }

  recordBearerAuthResult(req: IncomingMessage, ok: boolean): void {
    const clientIp = this.getClientIp(req);
    if (ok) {
      this.bearerFailuresByIp.delete(clientIp);
      return;
    }
    const now = Date.now();
    pruneRateMap(this.bearerFailuresByIp, (entry) => entry.lockedUntil <= now);
    const prev = this.bearerFailuresByIp.get(clientIp);
    const nextCount = (prev?.count ?? 0) + 1;
    const cooldownMs = nextCount >= 10 ? Math.min(300_000, 10_000 * 2 ** Math.min(5, nextCount - 10)) : 0;
    this.bearerFailuresByIp.set(clientIp, {
      count: nextCount,
      lockedUntil: cooldownMs > 0 ? now + cooldownMs : 0,
    });
  }

  checkLoginRateLimit(req: IncomingMessage): RateLimitDecision {
    return checkLockoutRateLimit(this.loginFailuresByIp, this.getClientIp(req), this.loginGlobalFailures);
  }

  #resolveActorLabel(req: IncomingMessage): string {
    const token = this.extractBearerToken(req, false);
    if (!token) {
      return `Remote Client (${this.getClientIp(req)})`;
    }
    if (tokensEqual(token, this.getToken())) {
      return "Paired Client (Master Token)";
    }
    const clientIp = this.getClientIp(req);
    const deviceSession = this.orchestrator.db.authenticateDeviceToken(token, clientIp);
    if (deviceSession) {
      return `Device ${deviceSession.device.deviceName} (${deviceSession.device.platform})`;
    }
    return `Remote Client (${clientIp})`;
  }

  recordLoginResult(req: IncomingMessage, ok: boolean): void {
    const clientIp = this.getClientIp(req);
    if (ok) {
      this.loginFailuresByIp.delete(clientIp);
      const now = Date.now();
      if (this.loginGlobalFailures.lockedUntil <= now && this.loginGlobalFailures.count > 0) {
        this.loginGlobalFailures = {
          count: Math.max(0, this.loginGlobalFailures.count - 1),
          lockedUntil: 0,
        };
      }
      return;
    }
    const now = Date.now();
    pruneRateMap(this.loginFailuresByIp, (entry) => entry.lockedUntil <= now);
    const prev = this.loginFailuresByIp.get(clientIp);
    const nextCount = (prev?.count ?? 0) + 1;
    const cooldownMs = nextCount >= 5 ? Math.min(900_000, 15_000 * 2 ** Math.min(6, nextCount - 5)) : 0;
    this.loginFailuresByIp.set(clientIp, {
      count: nextCount,
      lockedUntil: cooldownMs > 0 ? now + cooldownMs : 0,
    });
    const nextGlobalCount = this.loginGlobalFailures.count + 1;
    const globalCooldownMs =
      nextGlobalCount >= 15 ? Math.min(900_000, 15_000 * 2 ** Math.min(6, nextGlobalCount - 15)) : 0;
    this.loginGlobalFailures = {
      count: nextGlobalCount,
      lockedUntil:
        globalCooldownMs > 0
          ? Math.max(this.loginGlobalFailures.lockedUntil, now + globalCooldownMs)
          : this.loginGlobalFailures.lockedUntil,
    };
  }

  checkAdminPinRateLimit(req: IncomingMessage): RateLimitDecision {
    return this.#checkAdminPinRateLimitByKey(this.getClientIp(req));
  }

  #checkAdminPinRateLimitByKey(clientKey: string): RateLimitDecision {
    return checkLockoutRateLimit(this.adminPinFailuresByIp, clientKey, this.adminPinGlobalFailures);
  }

  recordAdminPinResult(
    req: IncomingMessage,
    ok: boolean,
    actionLabel: string,
    auditAction?: string,
  ): { locked: false } | { locked: true; retryAfterSeconds: number; attemptCount: number } {
    return this.#recordAdminPinResultByKey(
      this.getClientIp(req),
      this.#resolveActorLabel(req),
      ok,
      actionLabel,
      auditAction,
    );
  }

  #recordAdminPinResultByKey(
    clientKey: string,
    actorLabel: string,
    ok: boolean,
    actionLabel: string,
    auditAction?: string,
  ): { locked: false } | { locked: true; retryAfterSeconds: number; attemptCount: number } {
    if (ok) {
      this.adminPinFailuresByIp.delete(clientKey);
      const now = Date.now();
      if (this.adminPinGlobalFailures.lockedUntil <= now && this.adminPinGlobalFailures.count > 0) {
        this.adminPinGlobalFailures = {
          count: Math.max(0, this.adminPinGlobalFailures.count - 1),
          lockedUntil: 0,
        };
      }
      return { locked: false };
    }
    const now = Date.now();
    pruneRateMap(this.adminPinFailuresByIp, (entry) => entry.lockedUntil <= now);
    const ipEntry = this.adminPinFailuresByIp.get(clientKey);
    const nextIpCount = (ipEntry?.count ?? 0) + 1;
    const nextGlobalCount = this.adminPinGlobalFailures.count + 1;
    const cooldownFor = (count: number) =>
      count >= 3 ? Math.min(300_000, 5_000 * 2 ** Math.min(6, count - 3)) : 0;
    const ipCooldown = cooldownFor(nextIpCount);
    const globalCooldown = cooldownFor(nextGlobalCount);
    const nextIpLocked = ipCooldown > 0 ? now + ipCooldown : 0;
    const nextGlobalLocked = globalCooldown > 0 ? now + globalCooldown : 0;
    this.adminPinFailuresByIp.set(clientKey, { count: nextIpCount, lockedUntil: nextIpLocked });
    this.adminPinGlobalFailures = {
      count: nextGlobalCount,
      lockedUntil: Math.max(this.adminPinGlobalFailures.lockedUntil, nextGlobalLocked),
    };
    this.orchestrator.db.appendAuditLog({
      actor: actorLabel,
      category: "security",
      action: auditAction ?? "Remote Admin PIN Rejected",
      detail: `Rejected "${actionLabel}" from ${clientKey} (attempt ${nextIpCount}).`,
    });
    const lockUntil = Math.max(nextIpLocked, this.adminPinGlobalFailures.lockedUntil);
    if (lockUntil > now) {
      return {
        locked: true,
        retryAfterSeconds: Math.max(1, Math.ceil((lockUntil - now) / 1000)),
        attemptCount: nextIpCount,
      };
    }
    return { locked: false };
  }

  checkWebhookRateLimit(req: IncomingMessage, slug: string): RateLimitDecision {
    const now = Date.now();
    const key = `${this.getClientIp(req)}:${slug}`;
    pruneRateMap(this.webhookHitsByKey, (v) => v.resetAt <= now);
    const existing = this.webhookHitsByKey.get(key);
    if (!existing || existing.resetAt <= now) {
      this.webhookHitsByKey.set(key, { count: 1, resetAt: now + 60_000 });
      return { ok: true };
    }
    existing.count += 1;
    if (existing.count > 60) {
      return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)) };
    }
    return { ok: true };
  }

  // Serialize attempts so parallel requests cannot pass the lockout check together.
  private readonly pinChecks = new TaskPool(1);
  private pendingPinChecks = 0;
  async verifyAdminPinForActor(
    clientKey: string,
    actorLabel: string,
    presentedPin: string,
    actionLabel: string,
  ): Promise<AdminPinCheckResult> {
    if (this.pendingPinChecks >= 12) {
      return { ok: false, status: 429, retryAfterSeconds: 1, error: "Too many pending PIN checks." };
    }
    this.pendingPinChecks++;
    try {
      return await this.pinChecks.run(() => this.checkPin(clientKey, actorLabel, presentedPin, actionLabel));
    } finally {
      this.pendingPinChecks--;
    }
  }

  private async checkPin(
    clientKey: string,
    actorLabel: string,
    presentedPin: string,
    actionLabel: string,
  ): Promise<AdminPinCheckResult> {
    const storedHash = this.orchestrator.db.getSetting(BRIDGE_ADMIN_PIN_HASH_KEY)?.trim() ?? "";
    if (!storedHash) {
      const hostLabel = this.mode === "vps" ? "VPS host" : "host Mac";
      this.orchestrator.db.appendAuditLog({
        actor: actorLabel,
        category: "security",
        action: "Admin PIN Action Blocked",
        detail: `Blocked "${actionLabel}" because no Admin PIN is configured on the ${hostLabel}.`,
      });
      return {
        ok: false,
        status: 403,
        error: `Admin PIN is not configured on the ${hostLabel}. Set an Admin PIN in Settings before performing protected governance actions.`,
      };
    }

    const rate = this.#checkAdminPinRateLimitByKey(clientKey);
    if (!rate.ok) {
      return {
        ok: false,
        status: 429,
        retryAfterSeconds: rate.retryAfterSeconds,
        error: `Too many incorrect Admin PIN attempts. Try again in ${rate.retryAfterSeconds}s.`,
      };
    }

    const cleanPin = presentedPin.trim();
    if (!cleanPin) {
      return {
        ok: false,
        status: 403,
        error: "Admin PIN re-entry is required for this action.",
      };
    }

    const valid = await verifyStoredAdminPin(cleanPin, storedHash);
    if (this.orchestrator.db.getSetting(BRIDGE_ADMIN_PIN_HASH_KEY)?.trim() !== storedHash) {
      return { ok: false, status: 403, error: "Admin PIN changed. Please retry." };
    }
    if (!valid) {
      const failure = this.#recordAdminPinResultByKey(
        clientKey,
        actorLabel,
        false,
        actionLabel,
        "Admin PIN Rejected",
      );
      if (failure.locked) {
        return {
          ok: false,
          status: 429,
          retryAfterSeconds: failure.retryAfterSeconds,
          error: `Invalid Admin PIN. Locked for ${failure.retryAfterSeconds}s.`,
        };
      }
      return { ok: false, status: 403, error: "Invalid Admin PIN." };
    }

    this.#recordAdminPinResultByKey(clientKey, actorLabel, true, actionLabel);
    this.orchestrator.db.appendAuditLog({
      actor: actorLabel,
      category: "security",
      action: "Admin PIN Verified",
      detail: `Authorized "${actionLabel}" from ${clientKey}.`,
    });
    return { ok: true };
  }

  verifyAdminPinValue(
    req: IncomingMessage,
    presentedPin: string,
    actionLabel: string,
  ): Promise<AdminPinCheckResult> {
    return this.verifyAdminPinForActor(
      this.getClientIp(req),
      this.#resolveActorLabel(req),
      presentedPin,
      actionLabel,
    );
  }

  verifyAdminPinForRequest(req: IncomingMessage, actionLabel: string): Promise<AdminPinCheckResult> {
    const rawHeader = req.headers["x-sapbot-admin-pin"];
    const presentedPin = (typeof rawHeader === "string" ? rawHeader : "").trim();
    return this.verifyAdminPinValue(req, presentedPin, actionLabel);
  }

  #pruneExpiredAdminSessions(now = Date.now()): void {
    for (const [key, entry] of this.adminUnlockSessions) {
      if (entry.expiresAt <= now) {
        this.adminUnlockSessions.delete(key);
      }
    }
  }

  #resolveAdminUnlockSessionKey(
    req: IncomingMessage,
    authCtx?: BridgeAuthContext | null,
  ): {
    key: string;
    deviceId: string | null;
  } {
    const resolved =
      authCtx ?? this.resolveAuthContext(this.extractBearerToken(req, false), this.getClientIp(req));
    if (resolved?.kind === "device" && resolved.deviceId) {
      return { key: `device:${resolved.deviceId}`, deviceId: resolved.deviceId };
    }
    if (resolved?.kind === "master") {
      return { key: `master:${this.getClientIp(req)}`, deviceId: null };
    }
    return { key: `ip:${this.getClientIp(req)}`, deviceId: null };
  }

  hasActiveAdminUnlockSession(req: IncomingMessage, authCtx?: BridgeAuthContext | null): boolean {
    if (!this.hasAdminPin()) return false;
    const now = Date.now();
    this.#pruneExpiredAdminSessions(now);
    const { key } = this.#resolveAdminUnlockSessionKey(req, authCtx);
    const entry = this.adminUnlockSessions.get(key);
    return Boolean(entry && entry.expiresAt > now);
  }

  getAdminUnlockStatus(req: IncomingMessage, authCtx?: BridgeAuthContext | null): AdminUnlockStatus {
    const now = Date.now();
    this.#pruneExpiredAdminSessions(now);
    const adminPinConfigured = this.hasAdminPin();
    const comfortLevel = this.getSecurityComfortLevel();
    const ttlMinutes = this.getAdminUnlockTtlMinutes();
    if (!adminPinConfigured) {
      return {
        unlocked: false,
        expiresAt: null,
        remainingSeconds: 0,
        comfortLevel,
        ttlMinutes,
        adminPinConfigured: false,
      };
    }
    const { key } = this.#resolveAdminUnlockSessionKey(req, authCtx);
    const entry = this.adminUnlockSessions.get(key);
    if (!entry || entry.expiresAt <= now) {
      return {
        unlocked: false,
        expiresAt: null,
        remainingSeconds: 0,
        comfortLevel,
        ttlMinutes,
        adminPinConfigured: true,
      };
    }
    return {
      unlocked: true,
      expiresAt: new Date(entry.expiresAt).toISOString(),
      remainingSeconds: Math.max(0, Math.ceil((entry.expiresAt - now) / 1000)),
      comfortLevel,
      ttlMinutes,
      adminPinConfigured: true,
    };
  }

  async unlockAdminSession(
    req: IncomingMessage,
    presentedPin: string,
    authCtx?: BridgeAuthContext | null,
    ttlMinutesOverride?: number,
  ): Promise<AdminUnlockResult> {
    const check = await this.verifyAdminPinValue(req, presentedPin, "Unlock timed admin session");
    if (!check.ok) {
      return check;
    }
    const configuredTtl = this.getAdminUnlockTtlMinutes();
    const effectiveTtl =
      ttlMinutesOverride !== undefined && Number.isFinite(ttlMinutesOverride)
        ? Math.max(0, Math.min(1440, Math.floor(ttlMinutesOverride)))
        : configuredTtl;
    const { key, deviceId } = this.#resolveAdminUnlockSessionKey(req, authCtx);
    const actorLabel = this.#resolveActorLabel(req);
    const now = Date.now();
    if (effectiveTtl > 0) {
      this.#pruneExpiredAdminSessions(now);
      this.adminUnlockSessions.set(key, {
        unlockedAt: now,
        expiresAt: now + effectiveTtl * 60_000,
        actorLabel,
        deviceId,
      });
      this.orchestrator.db.appendAuditLog({
        actor: actorLabel,
        category: "security",
        action: "Admin Session Unlocked",
        detail: `Unlocked timed admin session for ${effectiveTtl}m (${key}).`,
      });
    } else {
      this.adminUnlockSessions.delete(key);
    }
    return {
      ok: true,
      statusData: this.getAdminUnlockStatus(req, authCtx),
    };
  }

  lockAdminSession(
    req: IncomingMessage,
    authCtx?: BridgeAuthContext | null,
    options?: { all?: boolean },
  ): AdminUnlockStatus {
    const actorLabel = this.#resolveActorLabel(req);
    if (options?.all) {
      this.adminUnlockSessions.clear();
      this.orchestrator.db.appendAuditLog({
        actor: actorLabel,
        category: "security",
        action: "Admin Session Locked",
        detail: "Locked all active timed admin sessions on host.",
      });
    } else {
      const { key } = this.#resolveAdminUnlockSessionKey(req, authCtx);
      const existed = this.adminUnlockSessions.delete(key);
      if (existed) {
        this.orchestrator.db.appendAuditLog({
          actor: actorLabel,
          category: "security",
          action: "Admin Session Locked",
          detail: `Locked timed admin session (${key}).`,
        });
      }
    }
    return this.getAdminUnlockStatus(req, authCtx);
  }

  unlockAdminSessionViaPasskey(
    req: IncomingMessage,
    authCtx: BridgeAuthContext | null | undefined,
    passkeyLabel: string,
    ttlMinutesOverride?: number,
  ): { statusData: AdminUnlockStatus; criticalProofToken: string } {
    const configuredTtl = this.getAdminUnlockTtlMinutes();
    const effectiveTtl =
      ttlMinutesOverride !== undefined && Number.isFinite(ttlMinutesOverride)
        ? Math.max(0, Math.min(1440, Math.floor(ttlMinutesOverride)))
        : configuredTtl;
    const { key, deviceId } = this.#resolveAdminUnlockSessionKey(req, authCtx);
    const actorLabel = this.#resolveActorLabel(req);
    const now = Date.now();
    this.#pruneExpiredAdminSessions(now);
    if (effectiveTtl > 0) {
      this.adminUnlockSessions.set(key, {
        unlockedAt: now,
        expiresAt: now + effectiveTtl * 60_000,
        actorLabel,
        deviceId,
      });
    }
    for (const [token, proof] of this.criticalPasskeyProofs) {
      if (proof.expiresAt <= now) {
        this.criticalPasskeyProofs.delete(token);
      }
    }
    const criticalProofToken = `sbpk_${randomBytes(24).toString("hex")}`;
    this.criticalPasskeyProofs.set(criticalProofToken, {
      sessionKey: key,
      deviceId,
      passkeyLabel,
      expiresAt: now + 60_000,
    });
    this.orchestrator.db.appendAuditLog({
      actor: actorLabel,
      category: "security",
      action: "Admin Session Unlocked (Passkey)",
      detail: `Verified Passkey "${passkeyLabel}" for ${effectiveTtl}m timed session (${key}).`,
    });
    return {
      statusData: this.getAdminUnlockStatus(req, authCtx),
      criticalProofToken,
    };
  }

  #consumeCriticalPasskeyProof(req: IncomingMessage, actionLabel: string): boolean {
    const rawProof = req.headers["x-sapbot-passkey-proof"];
    const token = (typeof rawProof === "string" ? rawProof : "").trim();
    if (!token) return false;
    const now = Date.now();
    const proof = this.criticalPasskeyProofs.get(token);
    if (!proof) return false;
    this.criticalPasskeyProofs.delete(token);
    if (proof.expiresAt <= now) return false;
    const { key } = this.#resolveAdminUnlockSessionKey(req);
    if (proof.sessionKey !== key) return false;
    this.orchestrator.db.appendAuditLog({
      actor: this.#resolveActorLabel(req),
      category: "security",
      action: "Admin Passkey Proof Verified",
      detail: `Authorized "${actionLabel}" using Passkey "${proof.passkeyLabel}".`,
    });
    return true;
  }

  clearDeviceAdminSessions(deviceId: string): void {
    this.adminUnlockSessions.delete(`device:${deviceId}`);
    for (const [key, entry] of this.adminUnlockSessions) {
      if (entry.deviceId === deviceId) {
        this.adminUnlockSessions.delete(key);
      }
    }
    for (const [token, proof] of this.criticalPasskeyProofs) {
      if (proof.deviceId === deviceId) {
        this.criticalPasskeyProofs.delete(token);
      }
    }
  }

  clearAllAdminSessions(): void {
    this.adminUnlockSessions.clear();
    this.criticalPasskeyProofs.clear();
  }

  async requireAdminPinHttp(
    req: IncomingMessage,
    res: ServerResponse,
    actionLabel: string,
    options?: RequireAdminPinOptions,
  ): Promise<boolean> {
    const tier: AdminActionTier = options?.tier ?? "sensitive";
    const comfortLevel = this.getSecurityComfortLevel();

    if (tier === "daily" && (comfortLevel === "comfortable" || comfortLevel === "balanced")) {
      return true;
    }
    if (tier === "standard" && comfortLevel === "comfortable") {
      return true;
    }

    if (!this.hasAdminPin() && (tier === "critical" || tier === "sensitive")) {
      writeJson(res, 403, {
        error: "Admin PIN is not configured. Set an Admin PIN before performing this protected action.",
        code: "ADMIN_PIN_NOT_CONFIGURED",
        tier,
        comfortLevel,
        adminPinConfigured: false,
      });
      return false;
    }

    if (this.#consumeCriticalPasskeyProof(req, actionLabel)) {
      return true;
    }

    const rawHeader = req.headers["x-sapbot-admin-pin"];
    const presentedPin = (typeof rawHeader === "string" ? rawHeader : "").trim();
    if (tier !== "critical" && !presentedPin && this.hasActiveAdminUnlockSession(req)) {
      return true;
    }

    const check = await this.verifyAdminPinForRequest(req, actionLabel);
    if (!check.ok) {
      if (check.retryAfterSeconds) {
        res.setHeader("Retry-After", String(check.retryAfterSeconds));
      }
      const adminPinConfigured = this.hasAdminPin();
      const code = !adminPinConfigured
        ? "ADMIN_PIN_NOT_CONFIGURED"
        : check.status === 429
          ? "ADMIN_PIN_LOCKED"
          : "ADMIN_PIN_REQUIRED";
      writeJson(res, check.status, {
        error: check.error,
        code,
        tier,
        comfortLevel,
        adminPinConfigured,
        retryAfterSeconds: check.retryAfterSeconds,
      });
      return false;
    }
    return true;
  }

  authorizeHttpRequest(req: IncomingMessage, res: ServerResponse): BridgeAuthContext | null {
    if (!this.isNetworkRouteAllowed(req)) {
      writeJson(res, 403, { error: "Access restricted to private LAN/VPN when Private LAN mode is active." });
      return null;
    }
    const rate = this.checkBearerRateLimit(req);
    if (!rate.ok) {
      res.setHeader("Retry-After", String(rate.retryAfterSeconds));
      writeJson(res, 429, {
        error: `Too many failed authentication attempts. Retry in ${rate.retryAfterSeconds}s.`,
      });
      return null;
    }
    const presented = this.extractBearerToken(req, false);
    const authContext = this.resolveAuthContext(presented, this.getClientIp(req));
    if (!authContext) {
      this.recordBearerAuthResult(req, false);
      writeJson(res, 401, { error: "Unauthorized" });
      return null;
    }
    this.recordBearerAuthResult(req, true);
    return authContext;
  }

  issueWsTicket(auth: BridgeAuthContext): {
    ticket: string;
    expiresAt: string;
    ttlSeconds: number;
  } | null {
    const now = Date.now();
    const ownerKey = auth.deviceId ?? "master";
    let ownerCount = 0;
    let oldestOwnerTicket: string | null = null;
    for (const [key, entry] of this.wsTickets) {
      if (entry.expiresAt <= now) {
        this.wsTickets.delete(key);
        continue;
      }
      if (entry.ownerKey === ownerKey) {
        ownerCount += 1;
        if (!oldestOwnerTicket) {
          oldestOwnerTicket = key;
        }
      }
    }
    if (ownerCount >= MAX_WS_TICKETS_PER_OWNER && oldestOwnerTicket) {
      this.wsTickets.delete(oldestOwnerTicket);
    }
    if (this.wsTickets.size >= MAX_WS_TICKETS) {
      return null;
    }
    const ticket = `sbwt_${randomBytes(24).toString("hex")}`;
    const expiresAtMs = now + WS_TICKET_TTL_MS;
    this.wsTickets.set(ticket, { auth, ownerKey, expiresAt: expiresAtMs });
    return {
      ticket,
      expiresAt: new Date(expiresAtMs).toISOString(),
      ttlSeconds: Math.round(WS_TICKET_TTL_MS / 1000),
    };
  }

  consumeWsTicket(rawTicket: string | null | undefined): BridgeAuthContext | null {
    const clean = rawTicket?.trim();
    if (!clean) return null;
    const entry = this.wsTickets.get(clean);
    if (!entry) return null;
    this.wsTickets.delete(clean);
    if (entry.expiresAt <= Date.now()) {
      return null;
    }
    if (entry.auth.kind === "device") {
      const device = this.orchestrator.db
        .listAuthDevices()
        .find((candidate) => candidate.id === entry.auth.deviceId);
      if (
        device?.status !== "active" ||
        device.userId !== entry.auth.userId ||
        !(Date.parse(device.expiresAt) > Date.now())
      ) {
        return null;
      }
    }
    return entry.auth;
  }

  clearDeviceTickets(deviceId: string): void {
    for (const [ticket, entry] of this.wsTickets) {
      if (entry.auth.deviceId === deviceId) this.wsTickets.delete(ticket);
    }
    this.clearDeviceAdminSessions(deviceId);
  }

  clearTickets(): void {
    this.wsTickets.clear();
    this.clearAllAdminSessions();
  }
}
