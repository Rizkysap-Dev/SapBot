import { createReadStream, existsSync, readdirSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  AuthLoginInputSchema,
  AuthSetupInputSchema,
  type BundleImportOptions,
  BundleImportOptionsSchema,
  type HostBridgeInfo,
  InitOwnerAccountInputSchema,
} from "@sapbot/contracts";
import { ZodError, z } from "zod";
import { runTransfer } from "../../services/transfer-client.js";
import {
  expandHome,
  isProtectedInternalPath,
  isWithinDir,
  realOrResolved,
} from "../../tools/tool-security.js";
import {
  ADMIN_PIN_MAX_LENGTH,
  ADMIN_PIN_MIN_LENGTH,
  BRIDGE_REQUIRE_DEVICE_APPROVAL_KEY,
  decodeRouteParam,
  isLoopbackIp,
  isValidSixDigitPin,
  readBinaryBody,
  readJsonBody,
  writeJson,
} from "../http-helpers.js";
import {
  base64UrlEncode,
  resolveWebAuthnRpId,
  verifyPasskeyAssertion,
  verifyPasskeyRegistration,
} from "../webauthn-passkey.js";
import type { PreAuthRouteContext, RouteContext } from "./route-context.js";

const DeviceApprovalPolicyBodySchema = z.object({ requireApproval: z.boolean() });

function buildInfoPayload(
  ctx: RouteContext,
  info: HostBridgeInfo,
  extras?: Record<string, unknown>,
): Record<string, unknown> {
  const unlockStatus = ctx.auth.getAdminUnlockStatus(ctx.req, ctx.authContext);
  return {
    hostName: info.hostName,
    messageOperationReceipts: true,
    port: info.port,
    lanUrls: info.lanUrls,
    primaryUrl: info.publicUrl ?? info.lanUrls[0] ?? `http://127.0.0.1:${info.port}`,
    publicUrl: info.publicUrl ?? null,
    connectUrl: info.connectUrl ?? null,
    connectQrDataUrl: info.connectQrDataUrl ?? null,
    mode: ctx.mode,
    platform: process.platform,
    workspaceRoot: ctx.orchestrator.workspaceManager.baseRoot,
    dbPath: ctx.orchestrator.db.path,
    paused: info.paused,
    adminPinConfigured: info.adminPinConfigured,
    securityComfortLevel: unlockStatus.comfortLevel,
    adminUnlockTtlMinutes: unlockStatus.ttlMinutes,
    adminSessionUnlocked: unlockStatus.unlocked,
    adminSessionExpiresAt: unlockStatus.expiresAt,
    hasPasskeys: ctx.orchestrator.db.hasAuthPasskeys(),
    environmentId: info.environmentId,
    authConfigured: ctx.orchestrator.db.hasAuthUsers(),
    currentDeviceId: ctx.authContext.deviceId,
    ...extras,
  };
}

/** Handle unauthenticated/bootstrap descriptor, setup, and login endpoints. */
export async function handlePublicAuthRoutes(ctx: PreAuthRouteContext): Promise<boolean> {
  const { req, res, pathname, method, orchestrator, auth } = ctx;

  if (method === "GET" && pathname === "/api/mcp/oauth/callback") {
    const code = ctx.url.searchParams.get("code")?.trim() || undefined;
    const state = ctx.url.searchParams.get("state")?.trim() || undefined;
    const error = ctx.url.searchParams.get("error")?.trim() || undefined;
    const errorDescription = ctx.url.searchParams.get("error_description")?.trim() || undefined;

    const escapeHtml = (raw: string) =>
      raw
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");

    try {
      const completed = await orchestrator.completeMcpOAuth({
        code,
        state,
        error,
        errorDescription,
      });
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(
        `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>SapBot MCP Connected</title><style>body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:#0b1120;color:#e2e8f0;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px}.card{max-width:440px;background:#111827;border:1px solid #1f2937;border-radius:16px;padding:24px;text-align:center}.badge{display:inline-block;padding:4px 10px;border-radius:999px;background:#064e3b;color:#34d399;font-size:12px;font-weight:600;margin-bottom:12px}h1{font-size:18px;margin:0 0 8px}p{font-size:14px;color:#94a3b8;margin:0;line-height:1.5}</style></head><body><div class="card"><div class="badge">Connected</div><h1>${escapeHtml(completed.flow.serverName)} Authorized</h1><p>You can close this browser tab and return to SapBot.</p></div></body></html>`,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : "OAuth sign-in failed.";
      res.writeHead(400, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(
        `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>SapBot MCP Auth Failed</title><style>body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:#0b1120;color:#e2e8f0;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px}.card{max-width:440px;background:#111827;border:1px solid #3f1d2e;border-radius:16px;padding:24px;text-align:center}.badge{display:inline-block;padding:4px 10px;border-radius:999px;background:#7f1d1d;color:#fca5a5;font-size:12px;font-weight:600;margin-bottom:12px}h1{font-size:18px;margin:0 0 8px}p{font-size:14px;color:#cbd5e1;margin:0;line-height:1.5}</style></head><body><div class="card"><div class="badge">Error</div><h1>Authorization Failed</h1><p>${escapeHtml(message)}</p></div></body></html>`,
      );
    }
    return true;
  }

  if (method === "GET" && pathname === "/api/connectors/oauth/callback") {
    const escapeHtml = (raw: string) =>
      raw
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");

    try {
      const completed = await orchestrator.completeConnectorOAuthByState(ctx.url.toString());
      if (completed.status === "error") {
        throw new Error(completed.error ?? "Connector OAuth failed.");
      }
      const label = completed.connectorId === "linkedin" ? "LinkedIn" : "Google Workspace";
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(
        `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>SapBot Connector Connected</title><style>body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:#0b1120;color:#e2e8f0;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px}.card{max-width:440px;background:#111827;border:1px solid #1f2937;border-radius:16px;padding:24px;text-align:center}.badge{display:inline-block;padding:4px 10px;border-radius:999px;background:#064e3b;color:#34d399;font-size:12px;font-weight:600;margin-bottom:12px}h1{font-size:18px;margin:0 0 8px}p{font-size:14px;color:#94a3b8;margin:0;line-height:1.5}</style></head><body><div class="card"><div class="badge">Connected</div><h1>${escapeHtml(label)} Authorized</h1><p>You can close this browser tab and return to SapBot.</p></div></body></html>`,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : "Connector OAuth sign-in failed.";
      res.writeHead(400, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(
        `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>SapBot Connector Auth Failed</title><style>body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:#0b1120;color:#e2e8f0;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px}.card{max-width:440px;background:#111827;border:1px solid #3f1d2e;border-radius:16px;padding:24px;text-align:center}.badge{display:inline-block;padding:4px 10px;border-radius:999px;background:#7f1d1d;color:#fca5a5;font-size:12px;font-weight:600;margin-bottom:12px}h1{font-size:18px;margin:0 0 8px}p{font-size:14px;color:#cbd5e1;margin:0;line-height:1.5}</style></head><body><div class="card"><div class="badge">Error</div><h1>Authorization Failed</h1><p>${escapeHtml(message)}</p></div></body></html>`,
      );
    }
    return true;
  }

  if (method === "GET" && pathname === "/api/descriptor") {
    if (!auth.isNetworkRouteAllowed(req)) {
      writeJson(res, 403, {
        error: "Access restricted to private LAN/VPN when Private LAN mode is active.",
      });
      return true;
    }
    writeJson(res, 200, ctx.getDescriptor());
    return true;
  }

  if (method === "POST" && pathname === "/api/auth/setup") {
    if (!auth.isNetworkRouteAllowed(req)) {
      writeJson(res, 403, {
        error: "Access restricted to private LAN/VPN when Private LAN mode is active.",
      });
      return true;
    }
    const loginRate = auth.checkLoginRateLimit(req);
    if (!loginRate.ok) {
      res.setHeader("Retry-After", String(loginRate.retryAfterSeconds));
      writeJson(res, 429, {
        error: `Too many authentication attempts. Retry in ${loginRate.retryAfterSeconds}s.`,
      });
      return true;
    }
    if (orchestrator.db.hasAuthUsers()) {
      writeJson(res, 409, { error: "Owner account is already configured. Please log in instead." });
      return true;
    }
    try {
      const body = AuthSetupInputSchema.parse(await readJsonBody(req));
      const clientIp = auth.getClientIp(req);
      const hasProxyHeader = Boolean(
        req.headers["x-forwarded-for"] ||
          req.headers["x-forwarded-host"] ||
          req.headers["x-forwarded-proto"] ||
          req.headers["x-real-ip"] ||
          req.headers.forwarded ||
          req.headers["cf-connecting-ip"],
      );
      const allowDirectLoopbackSetup =
        isLoopbackIp(req.socket.remoteAddress) && isLoopbackIp(clientIp) && !hasProxyHeader;
      if (!auth.hasValidBootstrapPairingToken(req, body.pairingToken) && !allowDirectLoopbackSetup) {
        auth.recordLoginResult(req, false);
        writeJson(res, 401, {
          error:
            'Bootstrap pairing token is required to initialize the owner account. Run "sapbot-server --print-pairing" on your VPS host, or copy the pairing token from SapBot Desktop → Settings → Mobile Connect.',
        });
        return true;
      }
      const user = orchestrator.db.createAuthUser({
        username: body.username,
        password: body.password,
      });
      const session = orchestrator.db.createAuthDeviceSession({
        userId: user.id,
        deviceName: body.deviceName ?? "Primary Device",
        platform: body.platform ?? "unknown",
        status: "active",
        lastIp: clientIp,
      });
      auth.recordLoginResult(req, true);
      orchestrator.db.appendAuditLog({
        actor: user.username,
        category: "security",
        action: "Owner Account Initialized",
        detail: `Created owner login "${user.username}" from ${clientIp} (${session.device.deviceName}).`,
      });
      writeJson(res, 201, {
        token: session.token,
        device: { ...session.device, current: true },
        pendingApproval: false,
        descriptor: ctx.getDescriptor(),
      });
    } catch (err) {
      auth.recordLoginResult(req, false);
      if (err instanceof ZodError) {
        const summary = err.issues
          .map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`)
          .join("; ");
        writeJson(res, 400, { error: `Validation error: ${summary}` });
        return true;
      }
      writeJson(res, 400, {
        error: err instanceof Error ? err.message : "Failed to initialize owner account.",
      });
    }
    return true;
  }

  if (method === "POST" && pathname === "/api/auth/login") {
    if (ctx.isPaused()) {
      const hostLabel = ctx.mode === "vps" ? "VPS host" : "host Mac";
      writeJson(res, 503, { error: `Mobile bridge is paused on the ${hostLabel}.` });
      return true;
    }
    if (!auth.isNetworkRouteAllowed(req)) {
      writeJson(res, 403, {
        error: "Access restricted to private LAN/VPN when Private LAN mode is active.",
      });
      return true;
    }
    const loginRate = auth.checkLoginRateLimit(req);
    if (!loginRate.ok) {
      res.setHeader("Retry-After", String(loginRate.retryAfterSeconds));
      writeJson(res, 429, {
        error: `Too many failed login attempts. Try again in ${loginRate.retryAfterSeconds}s.`,
        retryAfterSeconds: loginRate.retryAfterSeconds,
      });
      return true;
    }
    if (!orchestrator.db.hasAuthUsers()) {
      writeJson(res, 400, { error: "Owner account is not configured yet. Complete initial setup first." });
      return true;
    }
    try {
      const body = AuthLoginInputSchema.parse(await readJsonBody(req));
      const user = await orchestrator.db.verifyAuthCredentialsAsync(body.username, body.password);
      const clientIp = auth.getClientIp(req);
      if (!user) {
        auth.recordLoginResult(req, false);
        orchestrator.db.appendAuditLog({
          actor: body.username.trim().toLowerCase() || "Unknown",
          category: "security",
          action: "Login Failed",
          detail: `Rejected login attempt for "${body.username}" from ${clientIp}.`,
        });
        const afterRate = auth.checkLoginRateLimit(req);
        if (!afterRate.ok) {
          res.setHeader("Retry-After", String(afterRate.retryAfterSeconds));
          writeJson(res, 429, {
            error: `Invalid username or password. Locked for ${afterRate.retryAfterSeconds}s.`,
            retryAfterSeconds: afterRate.retryAfterSeconds,
          });
          return true;
        }
        writeJson(res, 401, { error: "Invalid username or password." });
        return true;
      }

      auth.recordLoginResult(req, true);
      const requireApproval = orchestrator.db.getSetting(BRIDGE_REQUIRE_DEVICE_APPROVAL_KEY) === "true";
      const hasActiveDevice = orchestrator.db
        .listAuthDevices()
        .some((device) => device.status === "active" && device.expiresAt > new Date().toISOString());
      const shouldQueueApproval = requireApproval && hasActiveDevice;

      const session = orchestrator.db.createAuthDeviceSession({
        userId: user.id,
        deviceName: body.deviceName ?? "Mobile Device",
        platform: body.platform ?? "unknown",
        status: shouldQueueApproval ? "pending" : "active",
        lastIp: clientIp,
      });

      orchestrator.db.appendAuditLog({
        actor: user.username,
        category: "security",
        action: shouldQueueApproval ? "Device Login Pending Approval" : "Device Login Succeeded",
        detail: `${session.device.deviceName} (${session.device.platform}) from ${clientIp}.`,
      });

      if (shouldQueueApproval) {
        writeJson(res, 202, {
          token: null,
          device: { ...session.device, current: false },
          pendingApproval: true,
          descriptor: ctx.getDescriptor(),
        });
        return true;
      }

      writeJson(res, 200, {
        token: session.token,
        device: { ...session.device, current: true },
        pendingApproval: false,
        descriptor: ctx.getDescriptor(),
      });
    } catch (err) {
      auth.recordLoginResult(req, false);
      if (err instanceof ZodError) {
        const summary = err.issues
          .map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`)
          .join("; ");
        writeJson(res, 400, { error: `Validation error: ${summary}` });
        return true;
      }
      writeJson(res, 400, { error: err instanceof Error ? err.message : "Login failed." });
    }
    return true;
  }

  if (method === "GET" && pathname === "/api/auth/passkeys/status") {
    if (!auth.isNetworkRouteAllowed(req)) {
      writeJson(res, 403, { error: "Access restricted to private LAN/VPN when Private LAN mode is active." });
      return true;
    }
    const hostHeader = typeof req.headers.host === "string" ? req.headers.host : null;
    const rpId = resolveWebAuthnRpId({ publicUrl: ctx.publicUrl, hostHeader });
    writeJson(res, 200, {
      hasPasskeys: orchestrator.db.hasAuthPasskeys(),
      rpId,
    });
    return true;
  }

  if (method === "POST" && pathname === "/api/auth/passkeys/login/options") {
    if (!auth.isNetworkRouteAllowed(req)) {
      writeJson(res, 403, { error: "Access restricted to private LAN/VPN when Private LAN mode is active." });
      return true;
    }
    if (ctx.isPaused()) {
      const hostLabel = ctx.mode === "vps" ? "VPS host" : "host Mac";
      writeJson(res, 503, { error: `Mobile bridge is paused on the ${hostLabel}.` });
      return true;
    }
    const rate = auth.checkLoginRateLimit(req);
    if (!rate.ok) {
      res.setHeader("Retry-After", String(rate.retryAfterSeconds));
      writeJson(res, 429, {
        error: `Too many failed login attempts. Try again in ${rate.retryAfterSeconds}s.`,
        retryAfterSeconds: rate.retryAfterSeconds,
      });
      return true;
    }
    const passkeys = orchestrator.db.listAuthPasskeys();
    if (passkeys.length === 0) {
      writeJson(res, 404, { error: "No Passkeys registered on this host yet." });
      return true;
    }
    const hostHeader = typeof req.headers.host === "string" ? req.headers.host : null;
    const rpId = resolveWebAuthnRpId({ publicUrl: ctx.publicUrl, hostHeader });
    const challengeRec = auth.passkeyChallenges.create({ kind: "login", rpId });
    writeJson(res, 200, {
      challenge: challengeRec.challenge,
      rpId,
      timeout: 60_000,
      userVerification: "preferred",
      allowCredentials: passkeys.map((pk) => ({
        id: pk.credentialId,
        type: "public-key",
        ...(pk.transports.length > 0 ? { transports: pk.transports } : {}),
      })),
    });
    return true;
  }

  if (method === "POST" && pathname === "/api/auth/passkeys/login/verify") {
    if (!auth.isNetworkRouteAllowed(req)) {
      writeJson(res, 403, { error: "Access restricted to private LAN/VPN when Private LAN mode is active." });
      return true;
    }
    if (ctx.isPaused()) {
      const hostLabel = ctx.mode === "vps" ? "VPS host" : "host Mac";
      writeJson(res, 503, { error: `Mobile bridge is paused on the ${hostLabel}.` });
      return true;
    }
    const rate = auth.checkLoginRateLimit(req);
    if (!rate.ok) {
      res.setHeader("Retry-After", String(rate.retryAfterSeconds));
      writeJson(res, 429, {
        error: `Too many failed login attempts. Try again in ${rate.retryAfterSeconds}s.`,
        retryAfterSeconds: rate.retryAfterSeconds,
      });
      return true;
    }
    try {
      const body = z
        .object({
          challenge: z.string().min(1),
          credentialId: z.string().min(1),
          clientDataJSON: z.string().min(1),
          authenticatorData: z.string().min(1),
          signature: z.string().min(1),
          deviceName: z.string().trim().min(1).max(120).optional(),
          platform: z.string().trim().min(1).max(60).optional(),
        })
        .parse(await readJsonBody(req));

      const challengeRec = auth.passkeyChallenges.consume(body.challenge, "login");
      if (!challengeRec) {
        auth.recordLoginResult(req, false);
        writeJson(res, 401, { error: "Passkey login challenge expired or invalid. Please try again." });
        return true;
      }

      const passkey = orchestrator.db.getAuthPasskeyByCredentialId(body.credentialId);
      if (!passkey) {
        auth.recordLoginResult(req, false);
        writeJson(res, 401, { error: "Unrecognized Passkey credential." });
        return true;
      }

      const verified = verifyPasskeyAssertion({
        clientDataJSON: body.clientDataJSON,
        authenticatorData: body.authenticatorData,
        signature: body.signature,
        publicKeyJwk: passkey.publicKeyJwk,
        algorithm: passkey.algorithm,
        storedSignCount: passkey.signCount,
        expectedChallenge: challengeRec.challenge,
        rpId: challengeRec.rpId,
        expectedOrigin: ctx.publicUrl,
      });

      orchestrator.db.touchAuthPasskeyUsage(passkey.id, verified.signCount);
      auth.recordLoginResult(req, true);

      const clientIp = auth.getClientIp(req);
      const requireApproval = orchestrator.db.getSetting(BRIDGE_REQUIRE_DEVICE_APPROVAL_KEY) === "true";
      const hasActiveDevice = orchestrator.db
        .listAuthDevices()
        .some((device) => device.status === "active" && device.expiresAt > new Date().toISOString());
      const shouldQueueApproval = requireApproval && hasActiveDevice;

      const session = orchestrator.db.createAuthDeviceSession({
        userId: passkey.userId,
        deviceName: body.deviceName ?? `Web Console (${passkey.label})`,
        platform: body.platform ?? "web",
        status: shouldQueueApproval ? "pending" : "active",
        lastIp: clientIp,
      });

      orchestrator.db.appendAuditLog({
        actor: `Passkey "${passkey.label}"`,
        category: "security",
        action: shouldQueueApproval ? "Passkey Login Pending Approval" : "Passkey Login Succeeded",
        detail: `${session.device.deviceName} from ${clientIp}.`,
      });

      if (shouldQueueApproval) {
        writeJson(res, 202, {
          token: null,
          device: { ...session.device, current: false },
          pendingApproval: true,
          descriptor: ctx.getDescriptor(),
        });
        return true;
      }

      writeJson(res, 200, {
        token: session.token,
        device: { ...session.device, current: true },
        pendingApproval: false,
        descriptor: ctx.getDescriptor(),
      });
    } catch (err) {
      auth.recordLoginResult(req, false);
      writeJson(res, 401, {
        error: err instanceof Error ? err.message : "Passkey login verification failed.",
      });
    }
    return true;
  }

  return false;
}

const activeTransfers = new WeakSet<RouteContext["orchestrator"]>();

async function withTransferLock(ctx: RouteContext, action: () => Promise<boolean>): Promise<boolean> {
  if (activeTransfers.has(ctx.orchestrator)) {
    writeJson(ctx.res, 409, { error: "A backup or bundle operation is already in progress." });
    return true;
  }
  activeTransfers.add(ctx.orchestrator);
  try {
    return await action();
  } finally {
    activeTransfers.delete(ctx.orchestrator);
  }
}

/** Handle authenticated auth, pairing, admin PIN, filesystem browse, diagnostics, and backup/bundle routes. */
export async function handleAuthRoutes(ctx: RouteContext): Promise<boolean> {
  const { req, res, url, pathname, method, orchestrator, auth, authContext, wsHub } = ctx;

  if (method === "GET" && pathname === "/api/info") {
    const info = await ctx.getInfo();
    writeJson(res, 200, buildInfoPayload(ctx, info));
    return true;
  }

  if (method === "POST" && pathname === "/api/auth/init-owner") {
    if (orchestrator.db.hasAuthUsers()) {
      writeJson(res, 409, { error: "Owner account is already configured." });
      return true;
    }
    if (auth.hasAdminPin()) {
      if (
        !(await auth.requireAdminPinHttp(req, res, "Initialize Owner login account", { tier: "critical" }))
      ) {
        return true;
      }
    } else if (authContext.kind !== "master") {
      writeJson(res, 403, {
        error: "Master pairing token is required to initialize the owner account.",
      });
      return true;
    }
    try {
      const body = InitOwnerAccountInputSchema.parse(await readJsonBody(req));
      const user = orchestrator.db.createAuthUser({
        username: body.username,
        password: body.password,
      });
      orchestrator.db.appendAuditLog({
        actor: user.username,
        category: "security",
        action: "Owner Account Initialized",
        detail: `Initialized owner login "${user.username}" via host bridge (${authContext.kind}).`,
      });
      const info = await ctx.getInfo();
      writeJson(res, 201, buildInfoPayload(ctx, info, { ok: true, username: user.username }));
    } catch (err) {
      if (err instanceof ZodError) {
        const summary = err.issues
          .map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`)
          .join("; ");
        writeJson(res, 400, { error: `Validation error: ${summary}` });
        return true;
      }
      writeJson(res, 400, {
        error: err instanceof Error ? err.message : "Failed to initialize owner account.",
      });
    }
    return true;
  }

  if (method === "POST" && pathname === "/api/bridge/rotate-token") {
    if (
      !(await auth.requireAdminPinHttp(req, res, "Rotate host bridge pairing token", { tier: "critical" }))
    ) {
      return true;
    }
    const freshToken = ctx.rotateToken();
    const hostLabel = ctx.mode === "vps" ? "VPS" : "host Mac";
    orchestrator.db.appendAuditLog({
      actor: "Owner",
      category: "bridge",
      action: "Rotate Bridge Pairing Token",
      detail: `Rotated pairing token on ${hostLabel}.`,
    });
    const info = await ctx.getInfo();
    writeJson(
      res,
      200,
      buildInfoPayload(ctx, info, {
        rotated: true,
        authKind: authContext.kind,
        ...(authContext.kind === "master"
          ? {
              token: freshToken,
              pairingUrl: info.pairingUrl,
              qrDataUrl: info.qrDataUrl,
            }
          : {}),
      }),
    );
    return true;
  }

  if (method === "POST" && pathname === "/api/bridge/pause") {
    if (
      !(await auth.requireAdminPinHttp(req, res, "Update host mobile bridge pause state", {
        tier: "sensitive",
      }))
    ) {
      return true;
    }
    const body = z.object({ paused: z.boolean() }).parse(await readJsonBody(req));
    ctx.setPaused(body.paused);
    const info = await ctx.getInfo();
    writeJson(res, 200, buildInfoPayload(ctx, info));
    return true;
  }

  if (method === "GET" && pathname === "/api/fs/dirs") {
    if (
      !(await auth.requireAdminPinHttp(req, res, "Browse host filesystem directories", { tier: "daily" }))
    ) {
      return true;
    }
    const requested = url.searchParams.get("path")?.trim() || orchestrator.workspaceManager.baseRoot;
    const resolved = realOrResolved(expandHome(requested));
    const allowedRoots = [
      orchestrator.workspaceManager.baseRoot,
      orchestrator.workspaceManager.sharedRoot,
      path.dirname(orchestrator.db.path),
      os.homedir(),
    ].map((root) => realOrResolved(root));
    const matchedRoots = allowedRoots.filter((root) => isWithinDir(resolved, root));
    const inAllowed = matchedRoots.length > 0;
    const requestedHasDotSegment =
      matchedRoots.length > 0 &&
      matchedRoots.every((root) => {
        if (resolved === root) return false;
        const rel = path.relative(root, resolved);
        return rel.split(path.sep).some((seg) => seg.startsWith(".") && seg !== "." && seg !== "..");
      });
    if (
      !inAllowed ||
      requestedHasDotSegment ||
      isProtectedInternalPath(resolved, orchestrator.workspaceManager.sharedRoot)
    ) {
      writeJson(res, 403, {
        error: "Requested directory is outside allowed host workspace roots.",
      });
      return true;
    }
    if (!existsSync(resolved) || !statSync(resolved).isDirectory()) {
      writeJson(res, 404, { error: "Directory not found on host." });
      return true;
    }
    const entries = readdirSync(resolved, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
      .map((entry) => ({
        name: entry.name,
        path: path.join(resolved, entry.name),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
    const parentDir = path.dirname(resolved);
    const canGoUp = parentDir !== resolved && allowedRoots.some((root) => isWithinDir(parentDir, root));
    writeJson(res, 200, {
      currentPath: resolved,
      parentPath: canGoUp ? parentDir : null,
      workspaceRoot: orchestrator.workspaceManager.baseRoot,
      directories: entries,
    });
    return true;
  }

  if (method === "POST" && pathname === "/api/auth/ws-ticket") {
    const ticket = auth.issueWsTicket(authContext);
    if (!ticket) {
      writeJson(res, 429, { error: "Too many active WebSocket tickets. Try again shortly." });
      return true;
    }
    writeJson(res, 200, ticket);
    return true;
  }

  if (method === "POST" && pathname === "/api/auth/logout") {
    const token = auth.extractBearerToken(req, false);
    const revoked = token ? orchestrator.db.revokeAuthDeviceByToken(token) : null;
    if (revoked) {
      auth.clearDeviceTickets(revoked.id);
      wsHub.disconnectDeviceSockets(revoked.id, "Logged out");
      orchestrator.db.appendAuditLog({
        actor: "Owner",
        category: "security",
        action: "Device Logged Out",
        detail: `Logged out device "${revoked.deviceName}" (${revoked.id}).`,
      });
    }
    writeJson(res, 200, { loggedOut: true, deviceId: revoked?.id ?? authContext.deviceId });
    return true;
  }

  if (method === "GET" && pathname === "/api/auth/devices") {
    const devices = orchestrator.db.listAuthDevices().map((device) => ({
      ...device,
      current: device.id === authContext.deviceId,
    }));
    const requireApproval = orchestrator.db.getSetting(BRIDGE_REQUIRE_DEVICE_APPROVAL_KEY) === "true";
    writeJson(res, 200, { devices, requireApproval });
    return true;
  }

  if (method === "PATCH" && pathname === "/api/auth/devices/policy") {
    if (!(await auth.requireAdminPinHttp(req, res, "Update device approval policy", { tier: "critical" }))) {
      return true;
    }
    const body = DeviceApprovalPolicyBodySchema.parse(await readJsonBody(req));
    orchestrator.db.setSetting(BRIDGE_REQUIRE_DEVICE_APPROVAL_KEY, body.requireApproval ? "true" : "false");
    writeJson(res, 200, { requireApproval: body.requireApproval });
    return true;
  }

  const deviceApproveMatch = pathname.match(/^\/api\/auth\/devices\/([^/]+)\/approve$/);
  if (deviceApproveMatch && method === "POST") {
    const deviceId = decodeRouteParam(deviceApproveMatch[1], "deviceId");
    if (!(await auth.requireAdminPinHttp(req, res, `Approve device "${deviceId}"`, { tier: "critical" }))) {
      return true;
    }
    const device = orchestrator.db.approveAuthDevice(deviceId);
    if (!device) {
      writeJson(res, 404, { error: "Device session not found" });
      return true;
    }
    orchestrator.db.appendAuditLog({
      actor: "Owner",
      category: "security",
      action: "Device Session Approved",
      detail: `Approved device "${device.deviceName}" (${device.id}).`,
    });
    writeJson(res, 200, { device: { ...device, current: device.id === authContext.deviceId } });
    return true;
  }

  const deviceDeleteMatch = pathname.match(/^\/api\/auth\/devices\/([^/]+)$/);
  if (deviceDeleteMatch && method === "DELETE") {
    const deviceId = decodeRouteParam(deviceDeleteMatch[1], "deviceId");
    if (!(await auth.requireAdminPinHttp(req, res, `Revoke device "${deviceId}"`, { tier: "critical" }))) {
      return true;
    }
    const device = orchestrator.db.revokeAuthDevice(deviceId);
    if (!device) {
      writeJson(res, 404, { error: "Device session not found" });
      return true;
    }
    auth.clearDeviceTickets(device.id);
    wsHub.disconnectDeviceSockets(device.id, "Device access revoked");
    orchestrator.db.appendAuditLog({
      actor: "Owner",
      category: "security",
      action: "Device Session Revoked",
      detail: `Revoked device "${device.deviceName}" (${device.id}).`,
    });
    writeJson(res, 200, { device: { ...device, current: device.id === authContext.deviceId } });
    return true;
  }

  if (method === "GET" && pathname === "/api/admin/pin-status") {
    writeJson(res, 200, { configured: auth.hasAdminPin() });
    return true;
  }

  if (method === "GET" && pathname === "/api/admin/unlock-status") {
    writeJson(res, 200, auth.getAdminUnlockStatus(req, authContext));
    return true;
  }

  if (method === "POST" && pathname === "/api/admin/unlock") {
    const body = z
      .object({
        pin: z.string().optional(),
        ttlMinutes: z.number().int().min(0).max(1440).optional(),
      })
      .parse(await readJsonBody(req).catch(() => ({})));
    const headerPin =
      typeof req.headers["x-sapbot-admin-pin"] === "string" ? req.headers["x-sapbot-admin-pin"].trim() : "";
    const presentedPin = (body.pin ?? headerPin).trim();
    const result = await auth.unlockAdminSession(req, presentedPin, authContext, body.ttlMinutes);
    if (!result.ok) {
      if (result.retryAfterSeconds) {
        res.setHeader("Retry-After", String(result.retryAfterSeconds));
      }
      const adminPinConfigured = auth.hasAdminPin();
      writeJson(res, result.status, {
        error: result.error,
        code: !adminPinConfigured
          ? "ADMIN_PIN_NOT_CONFIGURED"
          : result.status === 429
            ? "ADMIN_PIN_LOCKED"
            : "ADMIN_PIN_REQUIRED",
        adminPinConfigured,
        retryAfterSeconds: result.retryAfterSeconds,
      });
      return true;
    }
    writeJson(res, 200, result.statusData);
    return true;
  }

  if (method === "POST" && pathname === "/api/admin/lock") {
    const body = z.object({ all: z.boolean().optional() }).parse(await readJsonBody(req).catch(() => ({})));
    const statusData = auth.lockAdminSession(req, authContext, { all: body.all === true });
    writeJson(res, 200, statusData);
    return true;
  }

  if (method === "GET" && pathname === "/api/auth/passkeys") {
    const hostHeader = typeof req.headers.host === "string" ? req.headers.host : null;
    const rpId = resolveWebAuthnRpId({ publicUrl: ctx.publicUrl, hostHeader });
    writeJson(res, 200, {
      passkeys: orchestrator.db.listAuthPasskeys(),
      rpId,
    });
    return true;
  }

  if (method === "POST" && pathname === "/api/auth/passkeys/register/options") {
    if (auth.hasAdminPin()) {
      if (!(await auth.requireAdminPinHttp(req, res, "Register Passkey credential", { tier: "critical" }))) {
        return true;
      }
    } else if (authContext.kind !== "master") {
      const body = z
        .object({ ownerPassword: z.string().optional() })
        .parse(await readJsonBody(req).catch(() => ({})));
      const suppliedOwnerPassword = typeof body.ownerPassword === "string" ? body.ownerPassword : "";
      const rate = auth.checkAdminPinRateLimit(req);
      if (!rate.ok) {
        res.setHeader("Retry-After", String(rate.retryAfterSeconds));
        writeJson(res, 429, {
          error: `Too many incorrect owner password attempts. Try again in ${rate.retryAfterSeconds}s.`,
          retryAfterSeconds: rate.retryAfterSeconds,
        });
        return true;
      }
      const validOwnerPassword =
        suppliedOwnerPassword.length > 0 &&
        (await orchestrator.db.verifyOwnerPasswordAsync(suppliedOwnerPassword));
      if (!validOwnerPassword) {
        const failure = auth.recordAdminPinResult(
          req,
          false,
          "Register Passkey credential",
          "Passkey Registration Blocked",
        );
        writeJson(res, failure.locked ? 429 : 403, {
          error:
            "Owner password or master host session is required to register a Passkey when Admin PIN is not configured.",
          ...(failure.locked ? { retryAfterSeconds: failure.retryAfterSeconds } : {}),
        });
        return true;
      }
      auth.recordAdminPinResult(req, true, "Register Passkey credential");
    }
    const owner = orchestrator.db.getPrimaryAuthUser();
    if (!owner) {
      writeJson(res, 400, {
        error: "Create an Owner login account before registering a Passkey.",
      });
      return true;
    }
    const hostHeader = typeof req.headers.host === "string" ? req.headers.host : null;
    const rpId = resolveWebAuthnRpId({ publicUrl: ctx.publicUrl, hostHeader });
    const existing = orchestrator.db.listAuthPasskeys(owner.id);
    const challengeRec = auth.passkeyChallenges.create({
      kind: "register",
      rpId,
      userId: owner.id,
      deviceId: authContext.deviceId,
    });
    writeJson(res, 200, {
      challenge: challengeRec.challenge,
      rp: { id: rpId, name: "SapBot" },
      user: {
        id: base64UrlEncode(Buffer.from(owner.id, "utf8")),
        name: owner.username,
        displayName: owner.username,
      },
      pubKeyCredParams: [
        { type: "public-key", alg: -7 },
        { type: "public-key", alg: -257 },
      ],
      excludeCredentials: existing.map((pk) => ({
        id: pk.credentialId,
        type: "public-key",
        ...(pk.transports.length > 0 ? { transports: pk.transports } : {}),
      })),
      authenticatorSelection: {
        residentKey: "preferred",
        userVerification: "required",
      },
      timeout: 60_000,
      attestation: "none",
    });
    return true;
  }

  if (method === "POST" && pathname === "/api/auth/passkeys/register/verify") {
    try {
      const body = z
        .object({
          challenge: z.string().min(1),
          label: z.string().trim().min(1).max(80).optional(),
          clientDataJSON: z.string().min(1),
          attestationObject: z.string().min(1),
          transports: z.array(z.string()).optional(),
        })
        .parse(await readJsonBody(req));

      const challengeRec = auth.passkeyChallenges.consume(body.challenge, "register");
      if (!challengeRec?.userId) {
        writeJson(res, 400, { error: "Passkey registration challenge expired or invalid." });
        return true;
      }
      if (challengeRec.deviceId !== authContext.deviceId) {
        writeJson(res, 403, { error: "Passkey registration challenge does not match this device." });
        return true;
      }

      const verified = verifyPasskeyRegistration({
        clientDataJSON: body.clientDataJSON,
        attestationObject: body.attestationObject,
        expectedChallenge: challengeRec.challenge,
        rpId: challengeRec.rpId,
        expectedOrigin: ctx.publicUrl,
      });
      if (!verified.userVerified) {
        writeJson(res, 403, { error: "Passkey registration requires user verification." });
        return true;
      }

      const passkey = orchestrator.db.createAuthPasskey({
        userId: challengeRec.userId,
        credentialId: verified.credentialId,
        label: body.label ?? "Passkey",
        publicKeyJwk: verified.publicKeyJwk,
        algorithm: verified.algorithm,
        signCount: verified.signCount,
        transports: body.transports,
      });

      orchestrator.db.appendAuditLog({
        actor: authContext.deviceId ? `Device ${authContext.deviceId}` : "Owner",
        category: "security",
        action: "Passkey Registered",
        detail: `Registered WebAuthn Passkey "${passkey.label}" (${passkey.id}) for RP ${challengeRec.rpId}.`,
      });

      writeJson(res, 201, { passkey });
    } catch (err) {
      writeJson(res, 400, {
        error: err instanceof Error ? err.message : "Passkey registration failed.",
      });
    }
    return true;
  }

  const passkeyDeleteMatch = pathname.match(/^\/api\/auth\/passkeys\/([^/]+)$/);
  if (passkeyDeleteMatch && method === "DELETE") {
    const passkeyId = decodeRouteParam(passkeyDeleteMatch[1], "passkeyId");
    if (!(await auth.requireAdminPinHttp(req, res, `Delete Passkey "${passkeyId}"`, { tier: "critical" }))) {
      return true;
    }
    const deleted = orchestrator.db.deleteAuthPasskey(passkeyId);
    if (deleted) {
      orchestrator.db.appendAuditLog({
        actor: authContext.deviceId ? `Device ${authContext.deviceId}` : "Owner",
        category: "security",
        action: "Passkey Removed",
        detail: `Deleted WebAuthn Passkey "${passkeyId}".`,
      });
    }
    writeJson(res, deleted ? 200 : 404, { deleted });
    return true;
  }

  if (method === "POST" && pathname === "/api/admin/unlock/passkey/options") {
    if (!auth.hasAdminPin()) {
      writeJson(res, 403, {
        error: "Admin PIN is not configured. Set an Admin PIN before unlocking with a Passkey.",
        code: "ADMIN_PIN_NOT_CONFIGURED",
      });
      return true;
    }
    const passkeys = orchestrator.db.listAuthPasskeys();
    if (passkeys.length === 0) {
      writeJson(res, 404, { error: "No Passkeys registered on this host yet." });
      return true;
    }
    const hostHeader = typeof req.headers.host === "string" ? req.headers.host : null;
    const rpId = resolveWebAuthnRpId({ publicUrl: ctx.publicUrl, hostHeader });
    const challengeRec = auth.passkeyChallenges.create({
      kind: "unlock",
      rpId,
      deviceId: authContext.deviceId,
    });
    writeJson(res, 200, {
      challenge: challengeRec.challenge,
      rpId,
      timeout: 60_000,
      userVerification: "required",
      allowCredentials: passkeys.map((pk) => ({
        id: pk.credentialId,
        type: "public-key",
        ...(pk.transports.length > 0 ? { transports: pk.transports } : {}),
      })),
    });
    return true;
  }

  if (method === "POST" && pathname === "/api/admin/unlock/passkey/verify") {
    if (!auth.hasAdminPin()) {
      writeJson(res, 403, {
        error: "Admin PIN is not configured. Set an Admin PIN before unlocking with a Passkey.",
        code: "ADMIN_PIN_NOT_CONFIGURED",
      });
      return true;
    }
    const unlockRate = auth.checkAdminPinRateLimit(req);
    if (!unlockRate.ok) {
      res.setHeader("Retry-After", String(unlockRate.retryAfterSeconds));
      writeJson(res, 429, {
        error: `Too many Passkey unlock attempts. Try again in ${unlockRate.retryAfterSeconds}s.`,
        retryAfterSeconds: unlockRate.retryAfterSeconds,
      });
      return true;
    }
    try {
      const body = z
        .object({
          challenge: z.string().min(1),
          credentialId: z.string().min(1),
          clientDataJSON: z.string().min(1),
          authenticatorData: z.string().min(1),
          signature: z.string().min(1),
          ttlMinutes: z.number().int().min(0).max(1440).optional(),
        })
        .parse(await readJsonBody(req));

      const challengeRec = auth.passkeyChallenges.consume(body.challenge, "unlock");
      if (!challengeRec) {
        writeJson(res, 403, { error: "Passkey unlock challenge expired or invalid." });
        return true;
      }
      if (challengeRec.deviceId !== authContext.deviceId) {
        writeJson(res, 403, { error: "Passkey unlock challenge does not match this device." });
        return true;
      }

      const passkey = orchestrator.db.getAuthPasskeyByCredentialId(body.credentialId);
      if (!passkey) {
        writeJson(res, 403, { error: "Unrecognized Passkey credential." });
        return true;
      }

      const verified = verifyPasskeyAssertion({
        clientDataJSON: body.clientDataJSON,
        authenticatorData: body.authenticatorData,
        signature: body.signature,
        publicKeyJwk: passkey.publicKeyJwk,
        algorithm: passkey.algorithm,
        storedSignCount: passkey.signCount,
        expectedChallenge: challengeRec.challenge,
        rpId: challengeRec.rpId,
        expectedOrigin: ctx.publicUrl,
      });
      if (!verified.userVerified) {
        auth.recordAdminPinResult(req, false, "Unlock admin session with Passkey", "Passkey Unlock Blocked");
        writeJson(res, 403, { error: "Passkey unlock requires user verification." });
        return true;
      }

      orchestrator.db.touchAuthPasskeyUsage(passkey.id, verified.signCount);
      const unlocked = auth.unlockAdminSessionViaPasskey(req, authContext, passkey.label, body.ttlMinutes);
      writeJson(res, 200, {
        ...unlocked.statusData,
        criticalProofToken: unlocked.criticalProofToken,
      });
    } catch (err) {
      auth.recordAdminPinResult(req, false, "Unlock admin session with Passkey", "Passkey Unlock Blocked");
      writeJson(res, 403, {
        error: err instanceof Error ? err.message : "Passkey unlock verification failed.",
      });
    }
    return true;
  }

  if (method === "POST" && pathname === "/api/auth/change-password") {
    const rate = auth.checkLoginRateLimit(req);
    if (!rate.ok) {
      res.setHeader("Retry-After", String(rate.retryAfterSeconds));
      writeJson(res, 429, {
        error: `Too many password attempts. Try again in ${rate.retryAfterSeconds}s.`,
        retryAfterSeconds: rate.retryAfterSeconds,
      });
      return true;
    }
    if (!orchestrator.db.hasAuthUsers()) {
      writeJson(res, 400, { error: "Owner account is not configured yet on this host." });
      return true;
    }
    try {
      const body = z
        .object({
          currentPassword: z.string().min(1),
          newPassword: z.string().min(8).max(200),
        })
        .parse(await readJsonBody(req));
      const updated = await orchestrator.db.updateOwnerPasswordAsync(body.currentPassword, body.newPassword);
      if (!updated) {
        auth.recordLoginResult(req, false);
        const afterRate = auth.checkLoginRateLimit(req);
        if (!afterRate.ok) {
          res.setHeader("Retry-After", String(afterRate.retryAfterSeconds));
          writeJson(res, 429, {
            error: `Current owner password is incorrect. Locked for ${afterRate.retryAfterSeconds}s.`,
            retryAfterSeconds: afterRate.retryAfterSeconds,
          });
          return true;
        }
        writeJson(res, 403, { error: "Current owner password is incorrect." });
        return true;
      }
      auth.recordLoginResult(req, true);
      orchestrator.db.appendAuditLog({
        actor: updated.username,
        category: "security",
        action: "Owner Password Changed",
        detail: `Updated owner account password for "${updated.username}" from ${auth.getClientIp(req)}.`,
      });
      writeJson(res, 200, { ok: true, username: updated.username });
    } catch (err) {
      if (err instanceof ZodError) {
        writeJson(res, 400, {
          error: "New owner password must be between 8 and 200 characters.",
        });
        return true;
      }
      writeJson(res, 400, {
        error: err instanceof Error ? err.message : "Failed to update owner password.",
      });
    }
    return true;
  }

  if (pathname === "/api/admin/pin" && (method === "POST" || method === "DELETE")) {
    const hostLabel = ctx.mode === "vps" ? "VPS" : "host Mac";
    if (method === "POST") {
      const rawBody = z
        .object({
          pin: z.string().trim().min(ADMIN_PIN_MIN_LENGTH).max(ADMIN_PIN_MAX_LENGTH),
          currentPin: z.string().optional(),
          ownerPassword: z.string().optional(),
        })
        .safeParse(await readJsonBody(req));
      if (!rawBody.success || !isValidSixDigitPin(rawBody.data.pin)) {
        writeJson(res, 400, {
          error: "Security PIN must be exactly 6 numeric digits (0-9).",
        });
        return true;
      }
      const body = rawBody.data;
      if (auth.hasAdminPin()) {
        const headerPin =
          typeof req.headers["x-sapbot-admin-pin"] === "string"
            ? req.headers["x-sapbot-admin-pin"].trim()
            : "";
        const explicitCurrentPin = typeof body.currentPin === "string" ? body.currentPin.trim() : "";
        const suppliedCurrentPin = (explicitCurrentPin || headerPin).trim();
        const suppliedOwnerPassword = typeof body.ownerPassword === "string" ? body.ownerPassword : "";
        if (!explicitCurrentPin && suppliedOwnerPassword.length > 0 && orchestrator.db.hasAuthUsers()) {
          const rate = auth.checkAdminPinRateLimit(req);
          if (!rate.ok) {
            res.setHeader("Retry-After", String(rate.retryAfterSeconds));
            writeJson(res, 429, {
              error: `Too many incorrect owner password attempts. Try again in ${rate.retryAfterSeconds}s.`,
              retryAfterSeconds: rate.retryAfterSeconds,
            });
            return true;
          }
          const validOwnerPassword = await orchestrator.db.verifyOwnerPasswordAsync(suppliedOwnerPassword);
          if (!validOwnerPassword) {
            const failure = auth.recordAdminPinResult(
              req,
              false,
              `Reset Security PIN on ${hostLabel}`,
              "Security PIN Reset Blocked",
            );
            if (failure.locked) {
              res.setHeader("Retry-After", String(failure.retryAfterSeconds));
              writeJson(res, 429, {
                error: `Invalid owner password. Locked for ${failure.retryAfterSeconds}s.`,
                retryAfterSeconds: failure.retryAfterSeconds,
              });
              return true;
            }
            writeJson(res, 403, {
              error: "Invalid owner password. Enter your Owner Account Password to reset the 6-digit PIN.",
            });
            return true;
          }
          auth.recordAdminPinResult(req, true, `Reset Security PIN on ${hostLabel}`);
          auth.setAdminPin(body.pin);
          orchestrator.db.appendAuditLog({
            actor: "Owner",
            category: "security",
            action: "Reset Security PIN via Owner Password",
            detail: `Reset 6-digit Security PIN on ${hostLabel} using Owner Account Password.`,
          });
          writeJson(res, 200, { configured: true });
          return true;
        }
        const check = await auth.verifyAdminPinValue(
          req,
          suppliedCurrentPin,
          `Update Remote Admin PIN on ${hostLabel}`,
        );
        if (!check.ok) {
          if (check.retryAfterSeconds) {
            res.setHeader("Retry-After", String(check.retryAfterSeconds));
          }
          writeJson(res, check.status, {
            error: check.error,
            retryAfterSeconds: check.retryAfterSeconds,
          });
          return true;
        }
      } else if (authContext.kind !== "master") {
        const rate = auth.checkAdminPinRateLimit(req);
        if (!rate.ok) {
          res.setHeader("Retry-After", String(rate.retryAfterSeconds));
          writeJson(res, 429, {
            error: `Too many incorrect owner password attempts. Try again in ${rate.retryAfterSeconds}s.`,
            retryAfterSeconds: rate.retryAfterSeconds,
          });
          return true;
        }
        const validOwnerPassword =
          typeof body.ownerPassword === "string" &&
          body.ownerPassword.length > 0 &&
          (await orchestrator.db.verifyOwnerPasswordAsync(body.ownerPassword));
        if (!validOwnerPassword) {
          const failure = auth.recordAdminPinResult(
            req,
            false,
            "Set initial Remote Admin PIN",
            "Initial Remote Admin PIN Blocked",
          );
          if (failure.locked) {
            res.setHeader("Retry-After", String(failure.retryAfterSeconds));
            writeJson(res, 429, {
              error: `Invalid owner password. Locked for ${failure.retryAfterSeconds}s.`,
              retryAfterSeconds: failure.retryAfterSeconds,
            });
            return true;
          }
          writeJson(res, 403, {
            error:
              "Enter your verified owner password (or connect with the master pairing token) to set the initial Remote Admin PIN.",
          });
          return true;
        }
        auth.recordAdminPinResult(req, true, "Set initial Remote Admin PIN");
      }
      auth.setAdminPin(body.pin);
      writeJson(res, 200, { configured: true });
      return true;
    }
    if (
      !(await auth.requireAdminPinHttp(req, res, `Clear Remote Admin PIN on ${hostLabel}`, {
        tier: "critical",
      }))
    ) {
      return true;
    }
    auth.clearAdminPin();
    writeJson(res, 200, { configured: false });
    return true;
  }

  if (method === "GET" && pathname === "/api/system/metrics") {
    writeJson(res, 200, { metrics: orchestrator.getSystemMetrics() });
    return true;
  }

  if (method === "GET" && pathname === "/api/diagnostics") {
    if (!(await auth.requireAdminPinHttp(req, res, "Export host diagnostics", { tier: "daily" }))) {
      return true;
    }
    writeJson(res, 200, orchestrator.exportDiagnostics());
    return true;
  }

  if (method === "GET" && pathname === "/api/estop") {
    writeJson(res, 200, orchestrator.getEstopStatus());
    return true;
  }

  if (method === "POST" && pathname === "/api/estop") {
    if (!(await auth.requireAdminPinHttp(req, res, "Engage Emergency Stop (ESTOP)", { tier: "daily" }))) {
      return true;
    }
    const body = (await readJsonBody(req).catch(() => ({}))) as {
      reason?: string;
      abortActiveRuns?: boolean;
    };
    const actor = ctx.authContext.deviceId ?? ctx.authContext.userId ?? ctx.authContext.kind;
    const status = orchestrator.engageEmergencyStop({
      by: actor,
      reason: typeof body.reason === "string" ? body.reason : undefined,
      abortActiveRuns: body.abortActiveRuns,
    });
    writeJson(res, 200, status);
    return true;
  }

  if (method === "DELETE" && pathname === "/api/estop") {
    if (!(await auth.requireAdminPinHttp(req, res, "Release Emergency Stop (ESTOP)", { tier: "critical" }))) {
      return true;
    }
    const actor = ctx.authContext.deviceId ?? ctx.authContext.userId ?? ctx.authContext.kind;
    const status = orchestrator.releaseEmergencyStop({ by: actor });
    writeJson(res, 200, status);
    return true;
  }

  if (pathname === "/api/backup/full" && method === "GET") {
    if (!(await auth.requireAdminPinHttp(req, res, "Download full portable backup", { tier: "critical" }))) {
      return true;
    }
    return withTransferLock(ctx, async () => {
      const headerPassphraseRaw = req.headers["x-sapbot-backup-passphrase"];
      const hasPassphraseHeader = headerPassphraseRaw !== undefined;
      const headerPassphrase =
        typeof headerPassphraseRaw === "string"
          ? headerPassphraseRaw.trim()
          : Array.isArray(headerPassphraseRaw)
            ? (headerPassphraseRaw[0]?.trim() ?? "")
            : "";
      if (hasPassphraseHeader && headerPassphrase.length < 8) {
        writeJson(res, 400, {
          error: "Portable backup passphrase must be at least 8 characters when provided.",
        });
        return true;
      }
      const exported = await orchestrator.exportFullPortableBackupZipFile(ctx.mode, {
        ...(headerPassphrase ? { passphrase: headerPassphrase } : {}),
      });
      try {
        const stamp = new Date().toISOString().slice(0, 10);
        if (exported.byteLength > 128 * 1024 * 1024) {
          exported.cleanup();
          const msg =
            "Backup exceeds the 128 MiB HTTP restore limit. Use a local export or reduce the workspace.";
          writeJson(res, 413, {
            ok: false,
            error: msg,
            message: msg,
          });
          return true;
        }
        res.writeHead(200, {
          "Content-Type": "application/zip",
          "Content-Length": String(exported.byteLength),
          "Content-Disposition": `attachment; filename="sapbot-full-backup-${stamp}.zip"`,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          "X-SapBot-Backup-Encrypted": headerPassphrase ? "aes-256-gcm" : "plaintext-unencrypted",
          ...(!headerPassphrase
            ? {
                "X-SapBot-Backup-Warning":
                  "Archive was exported without encryption passphrase and includes database and vault key.",
              }
            : {}),
        });
        const stream = createReadStream(exported.filePath);
        stream.once("error", () => {
          exported.cleanup();
          if (!res.destroyed) res.destroy();
        });
        res.once("close", exported.cleanup);
        res.once("finish", exported.cleanup);
        stream.pipe(res);
      } catch (err) {
        exported.cleanup();
        throw err;
      }
      return true;
    });
  }

  if (pathname === "/api/backup/full/restore" && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Restore full portable backup", { tier: "critical" }))) {
      return true;
    }
    return withTransferLock(ctx, async () => {
      const headerPassphraseRaw = req.headers["x-sapbot-backup-passphrase"];
      const headerPassphrase =
        typeof headerPassphraseRaw === "string"
          ? headerPassphraseRaw.trim()
          : Array.isArray(headerPassphraseRaw)
            ? (headerPassphraseRaw[0]?.trim() ?? "")
            : "";
      const rawBuf = await readBinaryBody(req, 128 * 1024 * 1024);
      const isZip = rawBuf.length >= 2 && rawBuf[0] === 0x50 && rawBuf[1] === 0x4b;
      let zipBuffer = rawBuf;
      let passphrase = headerPassphrase || undefined;
      let allowLegacyUnencrypted: boolean | undefined;
      if (!isZip) {
        const body = z
          .object({
            zipBase64: z.string().min(1),
            passphrase: z.string().optional(),
            allowLegacyUnencrypted: z.boolean().optional(),
          })
          .parse(JSON.parse(rawBuf.toString("utf8")));
        zipBuffer = Buffer.from(body.zipBase64, "base64");
        passphrase = body.passphrase?.trim() || passphrase;
        allowLegacyUnencrypted = body.allowLegacyUnencrypted;
      }
      const result = await orchestrator.restoreFullPortableBackupZipAsync(zipBuffer, {
        ...(passphrase ? { passphrase } : {}),
        ...(allowLegacyUnencrypted !== undefined ? { allowLegacyUnencrypted } : {}),
      });
      writeJson(res, 200, { result });
      return true;
    });
  }

  if (pathname === "/api/backup/drill" && method === "POST") {
    if (
      !(await auth.requireAdminPinHttp(req, res, "Run isolated backup restore drill", { tier: "sensitive" }))
    ) {
      return true;
    }
    return withTransferLock(ctx, async () => {
      const headerPassphraseRaw = req.headers["x-sapbot-backup-passphrase"];
      const headerPassphrase =
        typeof headerPassphraseRaw === "string"
          ? headerPassphraseRaw.trim()
          : Array.isArray(headerPassphraseRaw)
            ? (headerPassphraseRaw[0]?.trim() ?? "")
            : "";
      const contentType = String(req.headers["content-type"] ?? "").toLowerCase();
      const rawBuf = await readBinaryBody(req, 128 * 1024 * 1024);
      const isBinaryZipOrEnvelope =
        contentType.includes("application/zip") ||
        contentType.includes("application/octet-stream") ||
        (rawBuf.length >= 2 && rawBuf[0] === 0x50 && rawBuf[1] === 0x4b) ||
        (rawBuf.length >= 4 && rawBuf.subarray(0, 4).toString("utf8") === "SBK1");

      if (isBinaryZipOrEnvelope && rawBuf.length > 0) {
        const report = await runTransfer({
          type: "drill",
          zipBuffer: rawBuf,
          workspaceRoot: orchestrator.workspaceManager.baseRoot,
          ...(headerPassphrase ? { passphrase: headerPassphrase } : {}),
        });
        writeJson(res, 200, { report });
        return true;
      }

      const parsedBody =
        rawBuf.length === 0
          ? { target: "live" as const }
          : z
              .object({
                target: z.enum(["live", "zip"]).optional(),
                zipBase64: z.string().min(1).optional(),
                passphrase: z.string().optional(),
              })
              .parse(JSON.parse(rawBuf.toString("utf8")));

      if (parsedBody.zipBase64) {
        const zipBuffer = Buffer.from(parsedBody.zipBase64, "base64");
        const passphrase = parsedBody.passphrase?.trim() || headerPassphrase || undefined;
        const report = await runTransfer({
          type: "drill",
          zipBuffer,
          workspaceRoot: orchestrator.workspaceManager.baseRoot,
          ...(passphrase ? { passphrase } : {}),
        });
        writeJson(res, 200, { report });
        return true;
      }

      if (parsedBody.target === "zip") {
        writeJson(res, 400, { error: "Missing zipBase64 payload for portable zip restore drill." });
        return true;
      }

      const report = await orchestrator.db.drillLiveSnapshot(orchestrator.workspaceManager.baseRoot);
      writeJson(res, 200, { report });
      return true;
    });
  }

  if (pathname === "/api/bundle/export" && method === "GET") {
    if (!(await auth.requireAdminPinHttp(req, res, "Export instance bundle", { tier: "sensitive" }))) {
      return true;
    }
    return withTransferLock(ctx, async () => {
      const format = url.searchParams.get("format") === "json" ? "json" : "zip";
      const zipBuf = await runTransfer({
        type: "export",
        bundle: orchestrator.exportInstanceBundle(ctx.version),
        json: format === "json",
      });
      if (format === "json") {
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        });
        res.end(zipBuf);
        return true;
      }
      res.writeHead(200, {
        "Content-Type": "application/zip",
        "Content-Length": String(zipBuf.byteLength),
        "Content-Disposition": `attachment; filename="sapbot-bundle-${new Date().toISOString().slice(0, 10)}.zip"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(zipBuf);
      return true;
    });
  }

  if (pathname === "/api/bundle/preview" && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Preview instance bundle", { tier: "daily" }))) {
      return true;
    }
    return withTransferLock(ctx, async () => {
      const raw = await readBinaryBody(req, 64 * 1024 * 1024);
      const { bundle, options } = await runTransfer({ type: "decode", raw });
      const parsedOptions = BundleImportOptionsSchema.optional().parse(options);
      const effectiveOptions: BundleImportOptions = {
        ...parsedOptions,
        stagedActivation: parsedOptions?.stagedActivation ?? true,
      };
      const preview = orchestrator.previewInstanceBundle(bundle, effectiveOptions);
      writeJson(res, 200, { preview });
      return true;
    });
  }

  if (pathname === "/api/bundle/import" && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Import instance bundle", { tier: "sensitive" }))) {
      return true;
    }
    return withTransferLock(ctx, async () => {
      const raw = await readBinaryBody(req, 64 * 1024 * 1024);
      const { bundle, options } = await runTransfer({ type: "decode", raw });
      const parsedOptions = BundleImportOptionsSchema.optional().parse(options);
      const effectiveOptions: BundleImportOptions = {
        ...parsedOptions,
        stagedActivation: parsedOptions?.stagedActivation ?? true,
      };
      const result = orchestrator.importInstanceBundle(bundle, effectiveOptions);
      writeJson(res, 200, { result });
      return true;
    });
  }

  if (pathname === "/api/bundle/batches" && method === "GET") {
    if (!(await auth.requireAdminPinHttp(req, res, "List bundle import batches", { tier: "daily" }))) {
      return true;
    }
    writeJson(res, 200, { batches: orchestrator.listBundleImportBatches() });
    return true;
  }

  if (pathname === "/api/bundle/rollback" && method === "POST") {
    if (!(await auth.requireAdminPinHttp(req, res, "Rollback bundle import", { tier: "sensitive" }))) {
      return true;
    }
    return withTransferLock(ctx, async () => {
      const parsed = z.object({ batchId: z.string().min(1) }).parse(await readJsonBody(req));
      const rollback = orchestrator.rollbackBundleImportBatch(parsed.batchId);
      writeJson(res, 200, { rollback });
      return true;
    });
  }

  return false;
}
