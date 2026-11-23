import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import {
  createReadStream,
  existsSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  AnyProviderIdSchema,
  AuditLogCategorySchema,
  AuthLoginInputSchema,
  AuthSetupInputSchema,
  BrowserActionInputSchema,
  BrowserViewerInputSchema,
  buildPairingUrl,
  CallMcpToolInputSchema,
  ComputerUseActionInputSchema,
  CreateAgentInputSchema,
  CreateAgentWaitInputSchema,
  CreateBrowserProxyInputSchema,
  CreateChannelInputSchema,
  CreateHostedSiteInputSchema,
  CreateMcpServerInputSchema,
  CreateMemoryInputSchema,
  CreateMessagingBridgeInputSchema,
  CreatePromptTemplateInputSchema,
  CreateProviderAccountInputSchema,
  CreateRoutineFlowLinkInputSchema,
  CreateRoutineInputSchema,
  CreateVaultItemInputSchema,
  CreateWebhookInputSchema,
  CreateWorkflowInputSchema,
  type EnvironmentDescriptor,
  type HostBridgeInfo,
  InstallMarketplaceSkillInputSchema,
  MacAutomationTargetSchema,
  PersonalSettingsPatchSchema,
  ProviderCredentialInputSchema,
  RemoteDesktopInputSchema,
  RemoteDesktopTargetSchema,
  ResolveInteractionInputSchema,
  SendAgentMailInputSchema,
  SendChannelMessageInputSchema,
  SendMessageInputSchema,
  ServerSettingsPatchSchema,
  SetSharedKvInputSchema,
  SignInProviderOptionsPatchSchema,
  SubmitProviderAuthCallbackInputSchema,
  UpdateAgentInputSchema,
  UpdateChannelInputSchema,
  UpdatePromptTemplateInputSchema,
  UpdateRoutineInputSchema,
  UpdateVaultItemInputSchema,
  UpdateWorkflowInputSchema,
  VoiceTranscribeInputSchema,
} from "@sapbot/contracts";
import QRCode from "qrcode";
import { WebSocket, WebSocketServer } from "ws";
import { ZodError, z } from "zod";
import type { SapBotOrchestrator } from "../runtime/orchestrator.js";
import { expandHome, isProtectedInternalPath, isWithinDir, realOrResolved } from "../tools/tool-security.js";

const BRIDGE_TOKEN_KEY = "bridge_auth_token";
const BRIDGE_PAUSED_KEY = "bridge_paused";
const BRIDGE_ADMIN_PIN_HASH_KEY = "bridge_admin_pin_hash";
const BRIDGE_REQUIRE_DEVICE_APPROVAL_KEY = "bridge_require_device_approval";
const ADMIN_PIN_MIN_LENGTH = 4;
const ADMIN_PIN_MAX_LENGTH = 32;
const WS_AUTH_TIMEOUT_MS = 5000;
const WS_HEARTBEAT_INTERVAL_MS = 30_000;
const WS_TICKET_TTL_MS = 30_000;
const MAX_WS_TICKETS = 256;
const MAX_WS_TICKETS_PER_OWNER = 16;
const MAX_WS_CLIENTS = 32;
const MAX_WS_CLIENTS_PER_IP = 8;
const MAX_PREAUTH_WS_CLIENTS = 12;
const MAX_PREAUTH_WS_CLIENTS_PER_IP = 4;
const MAX_PREAUTH_WS_FRAME_BYTES = 64 * 1024;
const MAX_RD_WS_CLIENTS = 4;
const MAX_RD_SESSIONS = 4;
const RD_DISCONNECT_GRACE_MS = 60_000;
const MAX_BODY_BYTES = 1_048_576;

interface BridgeAuthContext {
  kind: "master" | "device";
  deviceId: string | null;
  userId: string | null;
}

const DeviceApprovalPolicyBodySchema = z.object({ requireApproval: z.boolean() });

const JsonRecordSchema = z.record(z.string(), z.unknown());
const CreateThreadBodySchema = z.object({ title: z.string().trim().min(1).max(200).optional() });
const RenameThreadBodySchema = z.object({ title: z.string().trim().min(1).max(200) });
const SideQuestionBodySchema = z.object({
  question: z.string().trim().min(1),
  threadId: z.string().min(1).optional(),
});
const PutCredentialBodySchema = z.object({
  apiKey: z.string().nullable().optional(),
  baseUrl: z.string().nullable().optional(),
  defaultModel: z.string().nullable().optional(),
});
const BranchThreadBodySchema = z.object({
  upToMessageId: z.string().min(1).optional(),
  title: z.string().trim().min(1).max(200).optional(),
});
const ReactMessageBodySchema = z.object({
  emoji: z.string().trim().min(1).max(32).optional(),
  actor: z.string().trim().min(1).max(120).optional(),
});
const RunWorkflowBodySchema = z.object({ input: z.string().optional() });
const WaitCloseStatusSchema = z.enum(["closed", "cancelled"]);
const BrowserTakeoverBodySchema = z.object({
  enabled: z.boolean(),
  tabId: z.string().optional(),
});
const BrowserTabBodySchema = z.object({
  tabId: z.string().optional(),
});
const WaitCloseBodySchema = z.object({ status: WaitCloseStatusSchema.optional() });
const ToggleEnabledBodySchema = z.object({ enabled: z.boolean() });
const UpdateRoutineBodySchema = UpdateRoutineInputSchema.omit({ id: true }).refine(
  (data) => Object.values(data).some((value) => value !== undefined),
  { message: "At least one routine field must be provided" },
);
const TestBridgeBodySchema = z.object({ text: z.string().max(4000).optional() });
const VoiceSpeakBodySchema = z.object({ text: z.string().trim().min(1) });
const UpdateQueuePromptBodySchema = z.object({ prompt: z.string().trim().min(1).max(100_000) });
const StageAttachmentBodySchema = z.object({
  fileName: z.string().trim().min(1).max(200),
  content: z.string().min(1).max(12_000_000),
  isText: z.boolean().default(false),
});
const SignInBodySchema = z
  .object({
    providerId: AnyProviderIdSchema,
    options: SignInProviderOptionsPatchSchema.optional(),
  })
  .passthrough();
const SignOutBodySchema = z.object({
  providerId: AnyProviderIdSchema,
  accountId: z.string().min(1).optional(),
});
const AgentDataQueryBodySchema = z.object({
  sql: z.string().trim().min(1),
  params: z.array(z.union([z.string(), z.number(), z.boolean(), z.null()])).optional(),
});
const ThreadHiddenBodySchema = z.object({ hidden: z.boolean() });
const ThreadPinBodySchema = z.object({ pinned: z.boolean() });
const CreateRemoteDesktopSessionBodySchema = z.object({
  clientName: z.string().trim().min(1).max(120).optional(),
  displayId: z.string().min(1).optional(),
  fps: z.number().min(1).max(15).optional(),
  maxWidth: z.number().int().min(320).max(3840).optional(),
  target: RemoteDesktopTargetSchema.optional(),
});
const SelectRemoteDesktopDisplayBodySchema = z.object({
  displayId: z.string().trim().min(1),
  target: RemoteDesktopTargetSchema.optional(),
});

function sha256(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

function tokensEqual(a: string, b: string): boolean {
  return timingSafeEqual(sha256(a), sha256(b));
}

function hashAdminPin(pin: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(pin, salt, 32).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

function verifyStoredAdminPin(pin: string, storedHash: string): boolean {
  const parts = storedHash.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = scryptSync(pin, salt, 32);
    const expected = Buffer.from(expectedHex, "hex");
    if (derived.length !== expected.length) return false;
    return timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function decodeRouteParam(raw: string | undefined, label = "route parameter"): string {
  if (!raw) {
    throw new Error(`Missing ${label}`);
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    throw new Error(`Malformed ${label}`);
  }
  if (decoded.includes("\0")) {
    throw new Error(`Invalid ${label}`);
  }
  return decoded;
}

function stringArraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function isSafeHostedSitePath(
  candidatePath: string,
  baseRoot: string,
  sharedRoot: string,
  agentWorkspaces: string[],
): boolean {
  const trimmed = candidatePath.trim();
  if (!trimmed) return false;
  const expanded = expandHome(trimmed);
  let canonical: string;
  try {
    canonical = realOrResolved(expanded);
  } catch {
    return false;
  }
  const home = realOrResolved(os.homedir());
  const blockedExactAndParents = [
    "/",
    home,
    path.join(home, ".ssh"),
    path.join(home, ".gnupg"),
    path.join(home, ".aws"),
    path.join(home, ".sapbot"),
  ];
  for (const blocked of blockedExactAndParents) {
    const normBlocked = realOrResolved(blocked);
    if (canonical === normBlocked) {
      return false;
    }
    if (blocked !== "/" && blocked !== home && isWithinDir(canonical, normBlocked)) {
      return false;
    }
  }
  const systemPrefixes = [
    "/etc",
    "/private/etc",
    "/System",
    "/usr",
    "/bin",
    "/sbin",
    "/var/root",
    "/var/db",
    "/var/log",
    "/var/run",
    "/var/spool",
    "/var/backups",
    "/var/mail",
    "/var/audit",
    "/var/at",
    "/private/var/root",
    "/private/var/db",
    "/private/var/log",
    "/private/var/run",
    "/private/var/spool",
    "/private/var/backups",
    "/private/var/mail",
    "/private/var/audit",
    "/private/var/at",
  ];
  for (const sysDir of systemPrefixes) {
    if (isWithinDir(canonical, sysDir)) {
      return false;
    }
  }
  if (isProtectedInternalPath(canonical, sharedRoot)) {
    return false;
  }
  const allowedRoots = [baseRoot, sharedRoot, ...agentWorkspaces.filter((w) => w.trim())].filter(
    (r) => r.trim().length > 0,
  );
  const isInsideAllowedRoot = allowedRoots.some((root) => isWithinDir(canonical, root));
  if (!isInsideAllowedRoot) {
    return false;
  }
  if (
    (isWithinDir(canonical, "/var") || isWithinDir(canonical, "/private/var")) &&
    !isWithinDir(canonical, realOrResolved(os.tmpdir()))
  ) {
    return false;
  }
  return true;
}

function collectCandidateUrls(port: number): string[] {
  const interfaces = os.networkInterfaces();
  const tailscaleIps: string[] = [];
  const lanIps: string[] = [];

  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const addr of entries) {
      if (addr.family !== "IPv4" || addr.internal) continue;
      if (addr.address.startsWith("100.")) {
        tailscaleIps.push(addr.address);
      } else {
        lanIps.push(addr.address);
      }
    }
  }

  const orderedIps = [...tailscaleIps, ...lanIps, "127.0.0.1"];
  const uniqueIps = Array.from(new Set(orderedIps));
  return uniqueIps.map((ip) => `http://${ip}:${port}`);
}

async function readBinaryBody(req: IncomingMessage, maxBytes = MAX_BODY_BYTES): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;

    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error("Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on("end", () => {
      resolve(Buffer.concat(chunks));
    });

    req.on("error", reject);
  });
}

async function readRawBody(req: IncomingMessage, maxBytes = MAX_BODY_BYTES): Promise<string> {
  return (await readBinaryBody(req, maxBytes)).toString("utf8");
}

async function readJsonBody(req: IncomingMessage, maxBytes = MAX_BODY_BYTES): Promise<unknown> {
  const raw = (await readRawBody(req, maxBytes)).trim();
  if (!raw) {
    return {};
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error("Invalid JSON request body");
  }
}

const BRIDGE_MEDIA_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".bmp",
  ".avif",
  ".svg",
  ".mp4",
  ".webm",
  ".mov",
  ".m4v",
  ".mp3",
  ".wav",
  ".ogg",
  ".m4a",
  ".pdf",
  ".txt",
  ".md",
  ".csv",
]);

function resolveSafeBridgeMediaPath(
  candidatePath: string,
  extraRoots: string[] = [],
  sharedRoot?: string,
  includeHostUserMediaDirs = true,
): string | null {
  if (!candidatePath.trim()) return null;
  const ext = path.extname(candidatePath).toLowerCase();
  if (!BRIDGE_MEDIA_EXTENSIONS.has(ext)) {
    return null;
  }
  const allowedRoots = [
    ...extraRoots,
    ...(includeHostUserMediaDirs
      ? [
          path.join(os.homedir(), "SapBot"),
          path.join(os.homedir(), "Downloads"),
          path.join(os.homedir(), "Pictures"),
          path.join(os.homedir(), "Movies"),
          path.join(os.homedir(), "Desktop"),
        ]
      : []),
  ];
  try {
    if (!existsSync(candidatePath)) return null;
    const resolved = realpathSync(candidatePath);
    if (sharedRoot && isProtectedInternalPath(resolved, sharedRoot)) {
      return null;
    }
    for (const root of allowedRoots) {
      if (!root || !existsSync(root)) continue;
      const normalizedRoot = realpathSync(root);
      if (resolved === normalizedRoot || resolved.startsWith(`${normalizedRoot}${path.sep}`)) {
        return resolved;
      }
    }
  } catch {
    return null;
  }
  return null;
}

function guessBridgeMediaMime(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".webp") return "image/webp";
  if (ext === ".gif") return "image/gif";
  if (ext === ".bmp") return "image/bmp";
  if (ext === ".avif") return "image/avif";
  if (ext === ".svg") return "image/svg+xml";
  if (ext === ".mp4") return "video/mp4";
  if (ext === ".webm") return "video/webm";
  if (ext === ".mov") return "video/quicktime";
  if (ext === ".m4v") return "video/x-m4v";
  if (ext === ".mp3") return "audio/mpeg";
  if (ext === ".wav") return "audio/wav";
  if (ext === ".ogg") return "audio/ogg";
  if (ext === ".m4a") return "audio/mp4";
  if (ext === ".pdf") return "application/pdf";
  if (ext === ".txt" || ext === ".md") return "text/plain; charset=utf-8";
  if (ext === ".csv") return "text/csv; charset=utf-8";
  return "application/octet-stream";
}

function getLocalHostIpSet(): Set<string> {
  const ips = new Set<string>(["localhost", "127.0.0.1", "::1", "[::1]"]);
  const interfaces = os.networkInterfaces();
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const addr of entries) {
      if (addr.address) {
        const clean = addr.address.split("%")[0]?.toLowerCase() ?? "";
        if (clean) {
          ips.add(clean);
          if (clean.includes(":")) {
            ips.add(`[${clean}]`);
          }
        }
      }
    }
  }
  return ips;
}

function isLoopbackIp(rawIp: string | undefined): boolean {
  if (!rawIp) return false;
  let ip = rawIp.trim().toLowerCase().split("%")[0] ?? "";
  if (ip.startsWith("::ffff:")) {
    ip = ip.slice(7);
  }
  return ip === "::1" || ip === "127.0.0.1" || ip.startsWith("127.");
}

function isPrivateOrLoopbackIp(rawIp: string | undefined): boolean {
  if (!rawIp) return false;
  let ip = rawIp.trim().toLowerCase().split("%")[0] ?? "";
  if (ip.startsWith("::ffff:")) {
    ip = ip.slice(7);
  }
  if (!ip) return false;
  if (ip === "::1" || ip === "127.0.0.1" || ip.startsWith("127.")) {
    return true;
  }
  const v4Match = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4Match) {
    const a = Number(v4Match[1]);
    const b = Number(v4Match[2]);
    const c = Number(v4Match[3]);
    const d = Number(v4Match[4]);
    if ([a, b, c, d].some((n) => n < 0 || n > 255)) return false;
    if (a === 127 || a === 10) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 169 && b === 254) return true;
    return false;
  }
  // IPv6 ULA (fc00::/7) or link-local (fe80::/10)
  if (/^f[cd][0-9a-f]{2}:/.test(ip) || /^fe[89ab][0-9a-f]:/.test(ip)) {
    return true;
  }
  return false;
}

function isTrustedMobileWebOrigin(rawOrigin: string | undefined): string | null {
  if (!rawOrigin) return null;
  try {
    const parsed = new URL(rawOrigin);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase();
    const localHosts = getLocalHostIpSet();
    const isLocalMdns = host.endsWith(".local");
    const isTailscaleHttps = parsed.protocol === "https:" && host.endsWith(".ts.net");
    if (!localHosts.has(host) && !isLocalMdns && !isTailscaleHttps) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

function writeJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

export interface HostBridgeOptions {
  orchestrator: SapBotOrchestrator;
  host?: string;
  port?: number;
  publicUrl?: string;
  mode?: "local" | "vps";
  version?: string;
  trustProxy?: boolean;
  failOnPortInUse?: boolean;
}

function normalizePublicUrl(rawUrl: string | undefined): { url: string | null; origin: string | null } {
  const trimmed = rawUrl?.trim();
  if (!trimmed) return { url: null, origin: null };
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { url: null, origin: null };
    }
    return {
      url: parsed.toString().replace(/\/+$/, ""),
      origin: parsed.origin,
    };
  } catch {
    return { url: null, origin: null };
  }
}

export function readBridgePairingSnapshot(options: {
  db: SapBotOrchestrator["db"];
  port?: number;
  publicUrl?: string;
  mode?: "local" | "vps";
}): {
  environmentId: string;
  name: string;
  mode: "local" | "vps";
  publicUrl: string | null;
  lanUrls: string[];
  token: string;
  pairingUrl: string;
} {
  let token = options.db.getSetting(BRIDGE_TOKEN_KEY);
  if (!token || token.length < 32) {
    token = randomBytes(32).toString("hex");
    options.db.setSetting(BRIDGE_TOKEN_KEY, token);
  }
  const serverSettings = options.db.getServerSettings();
  const hostName = serverSettings.computerName.trim() || os.hostname() || "SapBot Server";
  const environmentId = options.db.getOrCreateEnvironmentId();
  const port = options.port ?? 4820;
  const normalizedPublic = normalizePublicUrl(options.publicUrl);
  const detectedUrls = collectCandidateUrls(port);
  const lanUrls = normalizedPublic.url
    ? [normalizedPublic.url, ...detectedUrls.filter((u) => u !== normalizedPublic.url)]
    : detectedUrls;
  const primaryUrl = normalizedPublic.url ?? lanUrls[0] ?? `http://127.0.0.1:${port}`;
  const pairingUrl = buildPairingUrl({
    url: primaryUrl,
    token,
    name: hostName,
    environmentId,
  });
  return {
    environmentId,
    name: hostName,
    mode: options.mode ?? "vps",
    publicUrl: normalizedPublic.url,
    lanUrls,
    token,
    pairingUrl,
  };
}

function rawDataByteLength(raw: WebSocket.RawData): number {
  if (Buffer.isBuffer(raw)) return raw.byteLength;
  if (raw instanceof ArrayBuffer) return raw.byteLength;
  if (Array.isArray(raw)) return raw.reduce((sum, buf) => sum + buf.byteLength, 0);
  return Buffer.byteLength(String(raw), "utf8");
}

function isHttpsRequest(req: IncomingMessage, trustProxy: boolean, publicUrl: string | null): boolean {
  if ((req.socket as { encrypted?: boolean }).encrypted) {
    return true;
  }
  if (trustProxy) {
    const xfProto =
      typeof req.headers["x-forwarded-proto"] === "string"
        ? req.headers["x-forwarded-proto"].split(",")[0]?.trim().toLowerCase()
        : "";
    if (xfProto === "https") {
      return true;
    }
  }
  return Boolean(publicUrl?.startsWith("https://"));
}

export class HostBridgeServer {
  private readonly orchestrator: SapBotOrchestrator;
  private readonly listenHost: string;
  private readonly requestedPort: number;
  private readonly publicUrl: string | null;
  private readonly publicOrigin: string | null;
  private readonly mode: "local" | "vps";
  private readonly version: string;
  private readonly trustProxy: boolean;
  private readonly failOnPortInUse: boolean;

  private httpServer: http.Server | null = null;
  private wss: WebSocketServer | null = null;
  private rdWss: WebSocketServer | null = null;
  private macNodeWss: WebSocketServer | null = null;
  private wsHeartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private readonly authenticatedWsClients = new Set<WebSocket>();
  private readonly wsDeviceIds = new WeakMap<WebSocket, string>();
  private readonly wsTickets = new Map<
    string,
    { auth: BridgeAuthContext; ownerKey: string; expiresAt: number }
  >();
  private readonly sitePreviewTickets = new Map<string, { siteId: string; expiresAt: number }>();
  private readonly sitePreviewSessions = new Map<string, { siteId: string; expiresAt: number }>();
  private readonly wsAliveMap = new WeakMap<WebSocket, boolean>();
  private readonly wsCountByIp = new Map<string, number>();
  private preAuthWsCount = 0;
  private readonly preAuthWsCountByIp = new Map<string, number>();
  private readonly activeRdSocketsBySession = new Map<string, number>();
  private readonly rdOrphanCleanupTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly bearerFailuresByIp = new Map<string, { count: number; lockedUntil: number }>();
  private readonly loginFailuresByIp = new Map<string, { count: number; lockedUntil: number }>();
  private loginGlobalFailures: { count: number; lockedUntil: number } = { count: 0, lockedUntil: 0 };
  private readonly adminPinFailuresByIp = new Map<string, { count: number; lockedUntil: number }>();
  private readonly webhookHitsByKey = new Map<string, { count: number; resetAt: number }>();
  private adminPinGlobalFailures: { count: number; lockedUntil: number } = { count: 0, lockedUntil: 0 };
  private unsubscribeOrchestrator: (() => void) | null = null;
  private runtimeBridgeFilePath: string | null = null;
  private boundPort = 0;

  constructor(options: HostBridgeOptions) {
    this.orchestrator = options.orchestrator;
    this.listenHost = options.host ?? "0.0.0.0";
    this.requestedPort = options.port ?? 4820;
    const normalized = normalizePublicUrl(options.publicUrl);
    this.publicUrl = normalized.url;
    this.publicOrigin = normalized.origin;
    this.mode = options.mode ?? options.orchestrator.mode;
    this.version = options.version ?? options.orchestrator.version;
    this.trustProxy = Boolean(options.trustProxy);
    this.failOnPortInUse = Boolean(options.failOnPortInUse);
  }

  getDescriptor(): EnvironmentDescriptor {
    return {
      ...this.orchestrator.getEnvironmentDescriptor(),
      mode: this.mode,
      version: this.version,
      paused: this.isPaused(),
    };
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

  isPaused(): boolean {
    return this.orchestrator.db.getSetting(BRIDGE_PAUSED_KEY) === "true";
  }

  setPaused(paused: boolean): boolean {
    this.orchestrator.db.setSetting(BRIDGE_PAUSED_KEY, paused ? "true" : "false");
    if (paused) {
      if (this.wss) {
        for (const client of this.wss.clients) {
          client.close(4002, "Mobile bridge paused");
        }
      }
      this.authenticatedWsClients.clear();
      if (this.rdWss) {
        for (const client of this.rdWss.clients) {
          client.close(4002, "Mobile bridge paused");
        }
      }
      if (this.macNodeWss) {
        for (const client of this.macNodeWss.clients) {
          client.close(4002, "Mobile bridge paused");
        }
      }
      this.orchestrator.remoteDesktop.closeAllSessions();
    }
    const hostLabel = this.mode === "vps" ? "VPS" : "host Mac";
    this.orchestrator.db.appendAuditLog({
      actor: "Owner",
      category: "bridge",
      action: paused ? "Pause Mobile Bridge" : "Resume Mobile Bridge",
      detail: paused
        ? `Paused Mobile Bridge remote access on ${hostLabel}.`
        : `Resumed Mobile Bridge remote access on ${hostLabel}.`,
    });
    return this.isPaused();
  }

  hasAdminPin(): boolean {
    const raw = this.orchestrator.db.getSetting(BRIDGE_ADMIN_PIN_HASH_KEY);
    return Boolean(raw && raw.trim().length > 0);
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
    const hostLabel = this.mode === "vps" ? "VPS" : "host Mac";
    this.orchestrator.db.appendAuditLog({
      actor: "Owner",
      category: "security",
      action: "Clear Remote Admin PIN",
      detail: `Cleared Remote Admin PIN on ${hostLabel} (privileged remote actions disabled).`,
    });
  }

  private getClientIp(req: IncomingMessage): string {
    const remote = req.socket.remoteAddress || "unknown";
    if (this.trustProxy && isPrivateOrLoopbackIp(remote)) {
      const xRealIp = typeof req.headers["x-real-ip"] === "string" ? req.headers["x-real-ip"].trim() : "";
      const xff = req.headers["x-forwarded-for"];
      const rawXff = typeof xff === "string" ? xff : Array.isArray(xff) ? (xff[xff.length - 1] ?? "") : "";
      const parts = rawXff
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean);
      const rightmostXff = parts[parts.length - 1] ?? "";
      if (xRealIp && rightmostXff) {
        const realIsPrivate = isPrivateOrLoopbackIp(xRealIp);
        const xffIsPrivate = isPrivateOrLoopbackIp(rightmostXff);
        // Never allow a private/spoofed X-Real-IP to mask a public rightmost XFF client IP (or vice versa)
        if (realIsPrivate !== xffIsPrivate) {
          return realIsPrivate ? rightmostXff : xRealIp;
        }
        return xRealIp;
      }
      if (rightmostXff) return rightmostXff;
      if (xRealIp) return xRealIp;
    }
    return remote;
  }

  private pruneRateMap<T>(map: Map<string, T>, isExpired: (entry: T) => boolean, maxEntries = 2000): void {
    if (map.size > 500) {
      for (const [key, entry] of map) {
        if (isExpired(entry)) {
          map.delete(key);
        }
      }
    }
    while (map.size >= maxEntries) {
      const oldest = map.keys().next().value;
      if (!oldest) break;
      map.delete(oldest);
    }
  }

  private hasValidBootstrapPairingToken(req: IncomingMessage, bodyPairingToken?: string): boolean {
    const candidate = this.extractBearerToken(req, false) ?? bodyPairingToken?.trim() ?? null;
    if (!candidate) return false;
    return tokensEqual(candidate, this.getToken());
  }

  private isTrustedWsOrigin(rawOrigin: string | undefined): boolean {
    if (!rawOrigin) return true;
    const clean = rawOrigin.trim();
    if (!clean) return true;
    if (isTrustedMobileWebOrigin(clean)) return true;
    if (this.publicOrigin && clean === this.publicOrigin) return true;
    if (clean === "capacitor://localhost" || clean === "ionic://localhost") return true;
    return false;
  }

  private verifyAdminPinForRequest(
    req: IncomingMessage,
    actionLabel: string,
  ): { ok: true } | { ok: false; status: 403 | 429; error: string; retryAfterSeconds?: number } {
    const rawHeader = req.headers["x-sapbot-admin-pin"];
    const presentedPin = (typeof rawHeader === "string" ? rawHeader : "").trim();
    return this.verifyAdminPinValue(req, presentedPin, actionLabel);
  }

  private requireAdminPinHttp(req: IncomingMessage, res: ServerResponse, actionLabel: string): boolean {
    const check = this.verifyAdminPinForRequest(req, actionLabel);
    if (!check.ok) {
      if (check.retryAfterSeconds) {
        res.setHeader("Retry-After", String(check.retryAfterSeconds));
      }
      writeJson(res, check.status, {
        error: check.error,
        retryAfterSeconds: check.retryAfterSeconds,
      });
      return false;
    }
    return true;
  }

  private checkWebhookRateLimit(
    req: IncomingMessage,
    slug: string,
  ): { ok: true } | { ok: false; retryAfterSeconds: number } {
    const now = Date.now();
    const key = `${this.getClientIp(req)}:${slug}`;
    this.pruneRateMap(this.webhookHitsByKey, (v) => v.resetAt <= now);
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

  private validateAuthorizedAttachmentPaths(
    res: ServerResponse,
    attachmentPaths: string[] | undefined,
    targetAgent: ReturnType<SapBotOrchestrator["listAgents"]>[number] | null,
  ): boolean {
    if (!attachmentPaths || attachmentPaths.length === 0) return true;
    const tmpAttachmentsDir = path.join(this.orchestrator.workspaceManager.sharedRoot, ".tmp-attachments");
    const allowedRoots = [
      tmpAttachmentsDir,
      this.orchestrator.workspaceManager.sharedRoot,
      ...(targetAgent
        ? [targetAgent.workspacePath, ...targetAgent.allowedFolders.filter((f) => f.trim()).map(expandHome)]
        : []),
    ];
    for (const rawAttPath of attachmentPaths) {
      const canonicalAtt = realOrResolved(expandHome(rawAttPath));
      const inExcluded = targetAgent
        ? targetAgent.excludedFolders.some((ex) => ex.trim() && isWithinDir(canonicalAtt, expandHome(ex)))
        : false;
      const isProtected = isProtectedInternalPath(
        canonicalAtt,
        this.orchestrator.workspaceManager.sharedRoot,
      );
      const inAllowed = allowedRoots.some((root) => isWithinDir(canonicalAtt, root));
      if (inExcluded || isProtected || !inAllowed || !existsSync(canonicalAtt)) {
        writeJson(res, 403, {
          error: "Attachment path is outside authorized directories or does not exist.",
        });
        return false;
      }
      try {
        if (!statSync(canonicalAtt).isFile()) {
          writeJson(res, 403, { error: "Attachment path must refer to a regular file." });
          return false;
        }
      } catch {
        writeJson(res, 403, { error: "Attachment path could not be accessed." });
        return false;
      }
    }
    return true;
  }

  rotateToken(): string {
    const fresh = randomBytes(32).toString("hex");
    this.orchestrator.db.setSetting(BRIDGE_TOKEN_KEY, fresh);
    if (this.wss) {
      for (const client of this.wss.clients) {
        client.close(4001, "Pairing token rotated");
      }
    }
    this.authenticatedWsClients.clear();
    if (this.rdWss) {
      for (const client of this.rdWss.clients) {
        client.close(4001, "Pairing token rotated");
      }
    }
    if (this.macNodeWss) {
      for (const client of this.macNodeWss.clients) {
        client.close(4001, "Pairing token rotated");
      }
    }
    this.orchestrator.remoteDesktop.closeAllSessions();
    return fresh;
  }

  private isNetworkRouteAllowed(req: IncomingMessage): boolean {
    if (this.publicUrl) {
      return true;
    }
    const routeMode = this.orchestrator.getPersonalSettings().mobileNetworkRoute;
    if (routeMode === "direct-all") {
      return true;
    }
    return isPrivateOrLoopbackIp(this.getClientIp(req));
  }

  private checkBearerRateLimit(
    req: IncomingMessage,
  ): { ok: true } | { ok: false; retryAfterSeconds: number } {
    const now = Date.now();
    this.pruneRateMap(this.bearerFailuresByIp, (entry) => entry.lockedUntil <= now);
    const clientIp = this.getClientIp(req);
    const entry = this.bearerFailuresByIp.get(clientIp);
    if (entry && entry.lockedUntil > now) {
      return {
        ok: false,
        retryAfterSeconds: Math.max(1, Math.ceil((entry.lockedUntil - now) / 1000)),
      };
    }
    return { ok: true };
  }

  private recordBearerAuthResult(req: IncomingMessage, ok: boolean): void {
    const clientIp = this.getClientIp(req);
    if (ok) {
      this.bearerFailuresByIp.delete(clientIp);
      return;
    }
    const now = Date.now();
    this.pruneRateMap(this.bearerFailuresByIp, (entry) => entry.lockedUntil <= now);
    const prev = this.bearerFailuresByIp.get(clientIp);
    const nextCount = (prev?.count ?? 0) + 1;
    const cooldownMs = nextCount >= 10 ? Math.min(300_000, 10_000 * 2 ** Math.min(5, nextCount - 10)) : 0;
    this.bearerFailuresByIp.set(clientIp, {
      count: nextCount,
      lockedUntil: cooldownMs > 0 ? now + cooldownMs : 0,
    });
  }

  private extractBearerToken(req: IncomingMessage, allowQueryToken = false): string | null {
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

  private checkAdminPinRateLimit(
    req: IncomingMessage,
  ): { ok: true } | { ok: false; retryAfterSeconds: number } {
    const now = Date.now();
    this.pruneRateMap(this.adminPinFailuresByIp, (entry) => entry.lockedUntil <= now);
    const clientIp = this.getClientIp(req);
    const ipEntry = this.adminPinFailuresByIp.get(clientIp);
    const activeLockUntil = Math.max(ipEntry?.lockedUntil ?? 0, this.adminPinGlobalFailures.lockedUntil);
    if (activeLockUntil > now) {
      return {
        ok: false,
        retryAfterSeconds: Math.max(1, Math.ceil((activeLockUntil - now) / 1000)),
      };
    }
    return { ok: true };
  }

  private recordAdminPinResult(
    req: IncomingMessage,
    ok: boolean,
    actionLabel: string,
    auditAction?: string,
  ): { locked: false } | { locked: true; retryAfterSeconds: number; attemptCount: number } {
    const clientIp = this.getClientIp(req);
    if (ok) {
      this.adminPinFailuresByIp.delete(clientIp);
      this.adminPinGlobalFailures = { count: 0, lockedUntil: 0 };
      return { locked: false };
    }
    const now = Date.now();
    this.pruneRateMap(this.adminPinFailuresByIp, (entry) => entry.lockedUntil <= now);
    const ipEntry = this.adminPinFailuresByIp.get(clientIp);
    const nextIpCount = (ipEntry?.count ?? 0) + 1;
    const nextGlobalCount = this.adminPinGlobalFailures.count + 1;
    const cooldownFor = (count: number) =>
      count >= 3 ? Math.min(300_000, 5_000 * 2 ** Math.min(6, count - 3)) : 0;
    const ipCooldown = cooldownFor(nextIpCount);
    const globalCooldown = cooldownFor(nextGlobalCount);
    const nextIpLocked = ipCooldown > 0 ? now + ipCooldown : 0;
    const nextGlobalLocked = globalCooldown > 0 ? now + globalCooldown : 0;
    this.adminPinFailuresByIp.set(clientIp, { count: nextIpCount, lockedUntil: nextIpLocked });
    this.adminPinGlobalFailures = {
      count: nextGlobalCount,
      lockedUntil: Math.max(this.adminPinGlobalFailures.lockedUntil, nextGlobalLocked),
    };
    this.orchestrator.db.appendAuditLog({
      actor: "Mobile",
      category: "security",
      action: auditAction ?? "Remote Admin PIN Rejected",
      detail: `Rejected "${actionLabel}" from ${clientIp} (attempt ${nextIpCount}).`,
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

  private verifyAdminPinValue(
    req: IncomingMessage,
    presentedPin: string,
    actionLabel: string,
  ): { ok: true } | { ok: false; status: 403 | 429; error: string; retryAfterSeconds?: number } {
    const storedHash = this.orchestrator.db.getSetting(BRIDGE_ADMIN_PIN_HASH_KEY)?.trim() ?? "";
    if (!storedHash) {
      const hostLabel = this.mode === "vps" ? "VPS host" : "host Mac";
      this.orchestrator.db.appendAuditLog({
        actor: "Mobile",
        category: "security",
        action: "Remote Admin Action Blocked",
        detail: `Blocked "${actionLabel}" because no Remote Admin PIN is configured on the ${hostLabel}.`,
      });
      return {
        ok: false,
        status: 403,
        error: `Remote Admin PIN is not configured on the ${hostLabel}. Set a Remote Admin PIN in Settings → Mobile Connect before performing sensitive remote changes.`,
      };
    }

    const rate = this.checkAdminPinRateLimit(req);
    if (!rate.ok) {
      return {
        ok: false,
        status: 429,
        retryAfterSeconds: rate.retryAfterSeconds,
        error: `Too many incorrect Remote Admin PIN attempts. Try again in ${rate.retryAfterSeconds}s.`,
      };
    }

    const cleanPin = presentedPin.trim();
    if (!cleanPin) {
      return {
        ok: false,
        status: 403,
        error: "Remote Admin PIN required for this action.",
      };
    }

    if (!verifyStoredAdminPin(cleanPin, storedHash)) {
      const failure = this.recordAdminPinResult(req, false, actionLabel, "Remote Admin PIN Rejected");
      if (failure.locked) {
        return {
          ok: false,
          status: 429,
          retryAfterSeconds: failure.retryAfterSeconds,
          error: `Invalid Remote Admin PIN. Locked for ${failure.retryAfterSeconds}s.`,
        };
      }
      return { ok: false, status: 403, error: "Invalid Remote Admin PIN." };
    }

    this.recordAdminPinResult(req, true, actionLabel);
    const clientIp = this.getClientIp(req);
    this.orchestrator.db.appendAuditLog({
      actor: "Mobile",
      category: "security",
      action: "Remote Admin PIN Verified",
      detail: `Authorized "${actionLabel}" from ${clientIp}.`,
    });
    return { ok: true };
  }

  private resolveAuthContext(presentedToken: string | null, clientIp: string): BridgeAuthContext | null {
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

  private canAttachAsMacNode(authCtx: BridgeAuthContext | null): boolean {
    if (!authCtx) return false;
    if (authCtx.kind === "master") return true;
    if (!authCtx.deviceId) return false;
    const device = this.orchestrator.db.listAuthDevices().find((d) => d.id === authCtx.deviceId);
    if (device?.status !== "active") return false;
    const platform = (device.platform ?? "").trim().toLowerCase();
    return platform === "darwin" || platform === "macos";
  }

  private checkLoginRateLimit(req: IncomingMessage): { ok: true } | { ok: false; retryAfterSeconds: number } {
    const now = Date.now();
    this.pruneRateMap(this.loginFailuresByIp, (entry) => entry.lockedUntil <= now);
    const clientIp = this.getClientIp(req);
    const entry = this.loginFailuresByIp.get(clientIp);
    const activeLockUntil = Math.max(entry?.lockedUntil ?? 0, this.loginGlobalFailures.lockedUntil);
    if (activeLockUntil > now) {
      return {
        ok: false,
        retryAfterSeconds: Math.max(1, Math.ceil((activeLockUntil - now) / 1000)),
      };
    }
    return { ok: true };
  }

  private recordLoginResult(req: IncomingMessage, ok: boolean): void {
    const clientIp = this.getClientIp(req);
    if (ok) {
      this.loginFailuresByIp.delete(clientIp);
      this.loginGlobalFailures = { count: 0, lockedUntil: 0 };
      return;
    }
    const now = Date.now();
    this.pruneRateMap(this.loginFailuresByIp, (entry) => entry.lockedUntil <= now);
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

  private issueWsTicket(auth: BridgeAuthContext): {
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

  private consumeWsTicket(rawTicket: string | null | undefined): BridgeAuthContext | null {
    const clean = rawTicket?.trim();
    if (!clean) return null;
    const entry = this.wsTickets.get(clean);
    if (!entry) return null;
    this.wsTickets.delete(clean);
    if (entry.expiresAt <= Date.now()) {
      return null;
    }
    return entry.auth;
  }

  private disconnectDeviceSockets(deviceId: string, reason = "Device session revoked"): void {
    if (this.wss) {
      for (const client of this.wss.clients) {
        if (this.wsDeviceIds.get(client) === deviceId) {
          this.authenticatedWsClients.delete(client);
          client.close(4001, reason);
        }
      }
    }
    if (this.rdWss) {
      for (const client of this.rdWss.clients) {
        if (this.wsDeviceIds.get(client) === deviceId) {
          client.close(4001, reason);
        }
      }
    }
    if (this.macNodeWss) {
      for (const client of this.macNodeWss.clients) {
        if (this.wsDeviceIds.get(client) === deviceId) {
          client.close(4001, reason);
        }
      }
    }
  }

  private authorizeHttpRequest(req: IncomingMessage, res: ServerResponse): BridgeAuthContext | null {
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

  private writeRuntimeBridgeFile(port: number): void {
    const dbPath = this.orchestrator.db.path;
    if (!dbPath || dbPath === ":memory:") return;
    try {
      const dir = path.dirname(dbPath);
      mkdirSync(dir, { recursive: true });
      const filePath = path.join(dir, "runtime-bridge.json");
      writeFileSync(
        filePath,
        JSON.stringify({
          port,
          host: this.listenHost,
          pid: process.pid,
          startedAt: new Date().toISOString(),
        }),
        { encoding: "utf8", mode: 0o600 },
      );
      this.runtimeBridgeFilePath = filePath;
    } catch {
      // Non-fatal if filesystem is read-only
    }
  }

  private removeRuntimeBridgeFile(): void {
    if (!this.runtimeBridgeFilePath) return;
    try {
      rmSync(this.runtimeBridgeFilePath, { force: true });
    } catch {
      // Ignore cleanup errors
    } finally {
      this.runtimeBridgeFilePath = null;
    }
  }

  async getInfo(): Promise<HostBridgeInfo> {
    const port = this.boundPort || this.requestedPort;
    const detectedUrls = collectCandidateUrls(port);
    const lanUrls = this.publicUrl
      ? [this.publicUrl, ...detectedUrls.filter((u) => u !== this.publicUrl)]
      : detectedUrls;
    const primaryUrl = this.publicUrl ?? lanUrls[0] ?? `http://127.0.0.1:${port}`;
    const hostName = this.orchestrator.getHostName();
    const token = this.getToken();
    const environmentId = this.orchestrator.db.getOrCreateEnvironmentId();
    const pairingUrl = buildPairingUrl({ url: primaryUrl, token, name: hostName, environmentId });
    const qrDataUrl = await QRCode.toDataURL(pairingUrl, {
      width: 320,
      margin: 2,
      color: { dark: "#0f172a", light: "#ffffff" },
    });

    return {
      port,
      hostName,
      lanUrls,
      token,
      pairingUrl,
      qrDataUrl,
      paused: this.isPaused(),
      adminPinConfigured: this.hasAdminPin(),
      environmentId,
      publicUrl: this.publicUrl,
    };
  }

  async start(): Promise<HostBridgeInfo> {
    if (this.httpServer) {
      return this.getInfo();
    }

    const server = http.createServer((req, res) => {
      void this.handleHttpRequest(req, res);
    });
    server.keepAliveTimeout = 65_000;
    server.headersTimeout = 66_000;

    const wss = new WebSocketServer({ noServer: true, maxPayload: 2 * 1024 * 1024 });
    const rdWss = new WebSocketServer({ noServer: true, maxPayload: 1 * 1024 * 1024 });
    const macNodeWss = new WebSocketServer({ noServer: true, maxPayload: 12 * 1024 * 1024 });

    const trackWsLifecycle = (ws: WebSocket, clientIp: string): void => {
      this.wsAliveMap.set(ws, true);
      this.wsCountByIp.set(clientIp, (this.wsCountByIp.get(clientIp) ?? 0) + 1);
      ws.on("pong", () => {
        this.wsAliveMap.set(ws, true);
      });
      let decremented = false;
      const releaseIp = () => {
        if (decremented) return;
        decremented = true;
        const cur = this.wsCountByIp.get(clientIp) ?? 0;
        if (cur <= 1) {
          this.wsCountByIp.delete(clientIp);
        } else {
          this.wsCountByIp.set(clientIp, cur - 1);
        }
      };
      ws.once("close", releaseIp);
      ws.once("error", releaseIp);
    };

    const trackPreAuthSlot = (ws: WebSocket, clientIp: string): (() => void) => {
      this.preAuthWsCount += 1;
      this.preAuthWsCountByIp.set(clientIp, (this.preAuthWsCountByIp.get(clientIp) ?? 0) + 1);
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        this.preAuthWsCount = Math.max(0, this.preAuthWsCount - 1);
        const cur = this.preAuthWsCountByIp.get(clientIp) ?? 0;
        if (cur <= 1) {
          this.preAuthWsCountByIp.delete(clientIp);
        } else {
          this.preAuthWsCountByIp.set(clientIp, cur - 1);
        }
      };
      ws.once("close", release);
      ws.once("error", release);
      return release;
    };

    this.wsHeartbeatTimer = setInterval(() => {
      for (const sockSet of [wss.clients, rdWss.clients, macNodeWss.clients]) {
        for (const ws of sockSet) {
          if (ws.readyState !== WebSocket.OPEN) continue;
          if (this.wsAliveMap.get(ws) === false) {
            ws.terminate();
            continue;
          }
          this.wsAliveMap.set(ws, false);
          ws.ping();
        }
      }
    }, WS_HEARTBEAT_INTERVAL_MS);
    this.wsHeartbeatTimer.unref();

    server.on("upgrade", (req, socket, head) => {
      let reqUrl: URL;
      try {
        reqUrl = new URL(req.url ?? "/", "http://localhost");
      } catch {
        socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }

      if (!this.isNetworkRouteAllowed(req)) {
        socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }

      const rawOrigin = typeof req.headers.origin === "string" ? req.headers.origin : undefined;
      if (!this.isTrustedWsOrigin(rawOrigin)) {
        socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }

      if (this.isPaused()) {
        socket.write("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }

      const bearerRate = this.checkBearerRateLimit(req);
      if (!bearerRate.ok) {
        socket.write("HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }

      const clientIp = this.getClientIp(req);
      const totalClients = wss.clients.size + rdWss.clients.size + macNodeWss.clients.size;
      const ipClients = this.wsCountByIp.get(clientIp) ?? 0;
      if (totalClients >= MAX_WS_CLIENTS || ipClients >= MAX_WS_CLIENTS_PER_IP) {
        socket.write("HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }

      if (reqUrl.searchParams.has("token")) {
        this.recordBearerAuthResult(req, false);
        socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }

      // Support single-use ?ticket=, Authorization header on upgrade, OR first-frame { type: "auth", token | ticket }
      const presentedTicket = reqUrl.searchParams.get("ticket");
      let preAuthContext: BridgeAuthContext | null = null;
      let viaTicket = false;

      if (presentedTicket !== null) {
        preAuthContext = this.consumeWsTicket(presentedTicket);
        if (!preAuthContext) {
          this.recordBearerAuthResult(req, false);
          socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
          socket.destroy();
          return;
        }
        viaTicket = true;
      } else {
        const presentedToken = this.extractBearerToken(req, false);
        if (presentedToken) {
          preAuthContext = this.resolveAuthContext(presentedToken, clientIp);
          if (!preAuthContext) {
            this.recordBearerAuthResult(req, false);
            socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
            socket.destroy();
            return;
          }
        }
      }

      if (preAuthContext) {
        this.recordBearerAuthResult(req, true);
      }

      if (reqUrl.pathname === "/ws/remote-desktop") {
        if (!preAuthContext) {
          this.recordBearerAuthResult(req, false);
          socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
          socket.destroy();
          return;
        }
        if (rdWss.clients.size >= MAX_RD_WS_CLIENTS) {
          socket.write("HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n");
          socket.destroy();
          return;
        }
        const authMeta = {
          authContext: preAuthContext,
          viaTicket,
          releasePreAuthSlot: null as (() => void) | null,
        };
        rdWss.handleUpgrade(req, socket, head, (ws) => {
          trackWsLifecycle(ws, clientIp);
          rdWss.emit("connection", ws, req, authMeta);
        });
        return;
      }

      if (reqUrl.pathname !== "/ws" && reqUrl.pathname !== "/ws/mac-node") {
        socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }

      if (!preAuthContext) {
        const preIpClients = this.preAuthWsCountByIp.get(clientIp) ?? 0;
        if (this.preAuthWsCount >= MAX_PREAUTH_WS_CLIENTS || preIpClients >= MAX_PREAUTH_WS_CLIENTS_PER_IP) {
          socket.write("HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n");
          socket.destroy();
          return;
        }
      }

      if (reqUrl.pathname === "/ws") {
        wss.handleUpgrade(req, socket, head, (ws) => {
          trackWsLifecycle(ws, clientIp);
          const releasePreAuthSlot = preAuthContext ? null : trackPreAuthSlot(ws, clientIp);
          wss.emit("connection", ws, req, { authContext: preAuthContext, viaTicket, releasePreAuthSlot });
        });
        return;
      }

      if (reqUrl.pathname === "/ws/mac-node") {
        macNodeWss.handleUpgrade(req, socket, head, (ws) => {
          trackWsLifecycle(ws, clientIp);
          const releasePreAuthSlot = preAuthContext ? null : trackPreAuthSlot(ws, clientIp);
          macNodeWss.emit("connection", ws, req, {
            authContext: preAuthContext,
            viaTicket,
            releasePreAuthSlot,
          });
        });
        return;
      }
    });

    wss.on(
      "connection",
      (
        ws: WebSocket,
        req: IncomingMessage,
        authMeta?: {
          authContext: BridgeAuthContext | null;
          viaTicket: boolean;
          releasePreAuthSlot?: (() => void) | null;
        },
      ) => {
        const preAuth = authMeta?.authContext ?? null;
        let authenticated = Boolean(preAuth);
        let authTimer: ReturnType<typeof setTimeout> | null = null;

        if (authenticated) {
          if (preAuth?.deviceId) {
            this.wsDeviceIds.set(ws, preAuth.deviceId);
          }
          this.authenticatedWsClients.add(ws);
          if (authMeta?.viaTicket && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "auth.ok" }));
          }
        } else {
          authTimer = setTimeout(() => {
            if (!authenticated && ws.readyState === WebSocket.OPEN) {
              ws.close(4001, "Authentication timeout");
            }
          }, WS_AUTH_TIMEOUT_MS);
          authTimer.unref();
        }

        const cleanup = () => {
          authMeta?.releasePreAuthSlot?.();
          if (authTimer) {
            clearTimeout(authTimer);
            authTimer = null;
          }
          this.authenticatedWsClients.delete(ws);
        };

        ws.on("error", cleanup);
        ws.on("close", cleanup);
        ws.on("message", (raw) => {
          if (!authenticated) {
            if (rawDataByteLength(raw) > MAX_PREAUTH_WS_FRAME_BYTES) {
              authMeta?.releasePreAuthSlot?.();
              this.recordBearerAuthResult(req, false);
              ws.close(1009, "Message too big");
              return;
            }
            const text = raw.toString("utf8");
            try {
              const parsed = JSON.parse(text) as { type?: unknown; token?: unknown; ticket?: unknown };
              if (parsed?.type === "auth" && !this.isPaused()) {
                const authCtx =
                  typeof parsed.ticket === "string"
                    ? this.consumeWsTicket(parsed.ticket)
                    : typeof parsed.token === "string"
                      ? this.resolveAuthContext(parsed.token, this.getClientIp(req))
                      : null;
                if (authCtx) {
                  authMeta?.releasePreAuthSlot?.();
                  this.recordBearerAuthResult(req, true);
                  authenticated = true;
                  if (authTimer) {
                    clearTimeout(authTimer);
                    authTimer = null;
                  }
                  if (authCtx.deviceId) {
                    this.wsDeviceIds.set(ws, authCtx.deviceId);
                  }
                  this.authenticatedWsClients.add(ws);
                  if (ws.readyState === WebSocket.OPEN) {
                    ws.send(JSON.stringify({ type: "auth.ok" }));
                  }
                  return;
                }
              }
            } catch {
              // Fall through to close
            }
            authMeta?.releasePreAuthSlot?.();
            this.recordBearerAuthResult(req, false);
            ws.close(4001, "Unauthorized");
            return;
          }

          const text = raw.toString("utf8");
          if (text === "ping") {
            ws.send("pong");
          }
        });
      },
    );

    macNodeWss.on(
      "connection",
      (
        ws: WebSocket,
        req: IncomingMessage,
        authMeta?: {
          authContext: BridgeAuthContext | null;
          viaTicket: boolean;
          releasePreAuthSlot?: (() => void) | null;
        },
      ) => {
        const preAuth = authMeta?.authContext ?? null;
        if (preAuth) {
          if (!this.canAttachAsMacNode(preAuth)) {
            ws.close(4003, "Forbidden: mobile device tokens cannot register as Mac Node");
            return;
          }
          if (preAuth.deviceId) {
            this.wsDeviceIds.set(ws, preAuth.deviceId);
          }
          if (authMeta?.viaTicket && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "auth.ok" }));
          }
          this.orchestrator.macNodeHub.attachWebSocket(ws);
          return;
        }

        let attached = false;
        const authTimer = setTimeout(() => {
          authMeta?.releasePreAuthSlot?.();
          if (!attached && ws.readyState === WebSocket.OPEN) {
            ws.close(4001, "Authentication timeout");
          }
        }, WS_AUTH_TIMEOUT_MS);
        authTimer.unref();

        const onAuthMessage = (raw: WebSocket.RawData) => {
          if (attached) return;
          if (rawDataByteLength(raw) > MAX_PREAUTH_WS_FRAME_BYTES) {
            authMeta?.releasePreAuthSlot?.();
            this.recordBearerAuthResult(req, false);
            clearTimeout(authTimer);
            ws.removeListener("message", onAuthMessage);
            ws.close(1009, "Message too big");
            return;
          }
          const text = raw.toString("utf8");
          try {
            const parsed = JSON.parse(text) as Record<string, unknown>;
            if (parsed?.type === "auth" && !this.isPaused()) {
              const authCtx =
                typeof parsed.ticket === "string"
                  ? this.consumeWsTicket(parsed.ticket)
                  : typeof parsed.token === "string"
                    ? this.resolveAuthContext(parsed.token, this.getClientIp(req))
                    : null;
              if (authCtx && this.canAttachAsMacNode(authCtx)) {
                authMeta?.releasePreAuthSlot?.();
                this.recordBearerAuthResult(req, true);
                if (authCtx.deviceId) {
                  this.wsDeviceIds.set(ws, authCtx.deviceId);
                }
                attached = true;
                clearTimeout(authTimer);
                ws.removeListener("message", onAuthMessage);
                if (ws.readyState === WebSocket.OPEN) {
                  ws.send(JSON.stringify({ type: "auth.ok" }));
                }
                this.orchestrator.macNodeHub.attachWebSocket(ws, {
                  mode:
                    parsed.mode === "off" || parsed.mode === "scoped" || parsed.mode === "full-access"
                      ? parsed.mode
                      : undefined,
                  hostName: typeof parsed.hostName === "string" ? parsed.hostName : undefined,
                  platform: typeof parsed.platform === "string" ? parsed.platform : undefined,
                  arch: typeof parsed.arch === "string" ? parsed.arch : undefined,
                  scopedFolders: Array.isArray(parsed.scopedFolders)
                    ? parsed.scopedFolders.filter((x): x is string => typeof x === "string")
                    : undefined,
                  excludedFolders: Array.isArray(parsed.excludedFolders)
                    ? parsed.excludedFolders.filter((x): x is string => typeof x === "string")
                    : undefined,
                  externalPolicy:
                    parsed.externalPolicy === "ask" || parsed.externalPolicy === "block"
                      ? parsed.externalPolicy
                      : undefined,
                  allowComputerUse:
                    typeof parsed.allowComputerUse === "boolean" ? parsed.allowComputerUse : undefined,
                  allowAppleAutomation:
                    typeof parsed.allowAppleAutomation === "boolean"
                      ? parsed.allowAppleAutomation
                      : undefined,
                  allowRemoteDesktopRelay:
                    typeof parsed.allowRemoteDesktopRelay === "boolean"
                      ? parsed.allowRemoteDesktopRelay
                      : undefined,
                });
                return;
              }
            }
          } catch {
            // Fall through to close
          }
          authMeta?.releasePreAuthSlot?.();
          this.recordBearerAuthResult(req, false);
          clearTimeout(authTimer);
          ws.removeListener("message", onAuthMessage);
          ws.close(4001, "Unauthorized");
        };

        ws.on("message", onAuthMessage);
        ws.once("close", () => {
          authMeta?.releasePreAuthSlot?.();
          clearTimeout(authTimer);
        });
        ws.once("error", () => {
          authMeta?.releasePreAuthSlot?.();
          clearTimeout(authTimer);
        });
      },
    );

    rdWss.on(
      "connection",
      (
        ws: WebSocket,
        req: IncomingMessage,
        authMeta?: { authContext: BridgeAuthContext | null; viaTicket: boolean },
      ) => {
        let reqUrl: URL;
        try {
          reqUrl = new URL(req.url ?? "/", "http://localhost");
        } catch {
          ws.close(1008, "Invalid URL");
          return;
        }

        const preAuth = authMeta?.authContext ?? null;
        if (preAuth?.deviceId) {
          this.wsDeviceIds.set(ws, preAuth.deviceId);
        }

        const headerPin =
          typeof req.headers["x-sapbot-admin-pin"] === "string"
            ? req.headers["x-sapbot-admin-pin"].trim()
            : "";
        if (preAuth && headerPin) {
          const pinCheck = this.verifyAdminPinValue(req, headerPin, "Remote Desktop WebSocket stream");
          if (!pinCheck.ok) {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: "error", error: pinCheck.error }));
            }
            ws.close(4003, "Admin PIN required");
            return;
          }
          if (authMeta?.viaTicket && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "auth.ok" }));
          }
          this.#attachRemoteDesktopSocket(ws, reqUrl);
          return;
        }

        let attached = false;
        const authTimer = setTimeout(() => {
          if (!attached && ws.readyState === WebSocket.OPEN) {
            ws.close(4001, "Authentication timeout");
          }
        }, WS_AUTH_TIMEOUT_MS);
        authTimer.unref();

        const onAuthMessage = (raw: WebSocket.RawData) => {
          if (attached) return;
          if (rawDataByteLength(raw) > MAX_PREAUTH_WS_FRAME_BYTES) {
            this.recordBearerAuthResult(req, false);
            clearTimeout(authTimer);
            ws.removeListener("message", onAuthMessage);
            ws.close(1009, "Message too big");
            return;
          }
          const text = raw.toString("utf8");
          try {
            const parsed = JSON.parse(text) as {
              type?: unknown;
              token?: unknown;
              ticket?: unknown;
              adminPin?: unknown;
            };
            if (parsed?.type === "auth" && !this.isPaused()) {
              const authCtx =
                preAuth ??
                (typeof parsed.ticket === "string"
                  ? this.consumeWsTicket(parsed.ticket)
                  : typeof parsed.token === "string"
                    ? this.resolveAuthContext(parsed.token, this.getClientIp(req))
                    : null);
              if (authCtx) {
                this.recordBearerAuthResult(req, true);
                if (authCtx.deviceId) {
                  this.wsDeviceIds.set(ws, authCtx.deviceId);
                }
                const suppliedPin = typeof parsed.adminPin === "string" ? parsed.adminPin : headerPin;
                const pinCheck = this.verifyAdminPinValue(
                  req,
                  suppliedPin,
                  "Remote Desktop WebSocket stream",
                );
                if (!pinCheck.ok) {
                  clearTimeout(authTimer);
                  ws.removeListener("message", onAuthMessage);
                  if (ws.readyState === WebSocket.OPEN) {
                    ws.send(JSON.stringify({ type: "error", error: pinCheck.error }));
                  }
                  ws.close(4003, "Admin PIN required");
                  return;
                }
                attached = true;
                clearTimeout(authTimer);
                ws.removeListener("message", onAuthMessage);
                if (ws.readyState === WebSocket.OPEN) {
                  ws.send(JSON.stringify({ type: "auth.ok" }));
                }
                this.#attachRemoteDesktopSocket(ws, reqUrl);
                return;
              }
            }
          } catch {
            // Fall through to close
          }
          this.recordBearerAuthResult(req, false);
          clearTimeout(authTimer);
          ws.removeListener("message", onAuthMessage);
          ws.close(4001, "Unauthorized");
        };

        ws.on("message", onAuthMessage);
        ws.once("close", () => clearTimeout(authTimer));
        ws.once("error", () => clearTimeout(authTimer));
      },
    );

    this.unsubscribeOrchestrator = this.orchestrator.subscribe((event) => {
      const payload = JSON.stringify(event);
      for (const client of this.authenticatedWsClients) {
        if (client.readyState === WebSocket.OPEN && client.bufferedAmount <= 1_048_576) {
          client.send(payload);
        }
      }
    });

    const bindPort = async (port: number): Promise<number> =>
      new Promise((resolve, reject) => {
        const onError = (err: NodeJS.ErrnoException) => {
          server.removeListener("listening", onListening);
          reject(err);
        };
        const onListening = () => {
          server.removeListener("error", onError);
          const addr = server.address();
          resolve(typeof addr === "object" && addr ? addr.port : port);
        };
        server.once("error", onError);
        server.once("listening", onListening);
        server.listen(port, this.listenHost);
      });

    try {
      this.boundPort = await bindPort(this.requestedPort);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "EADDRINUSE" && this.requestedPort !== 0 && !this.failOnPortInUse) {
        this.boundPort = await bindPort(0);
      } else {
        throw err;
      }
    }

    this.httpServer = server;
    this.wss = wss;
    this.rdWss = rdWss;
    this.macNodeWss = macNodeWss;
    this.writeRuntimeBridgeFile(this.boundPort);
    return this.getInfo();
  }

  async stop(): Promise<void> {
    this.removeRuntimeBridgeFile();

    if (this.wsHeartbeatTimer) {
      clearInterval(this.wsHeartbeatTimer);
      this.wsHeartbeatTimer = null;
    }

    for (const timer of this.rdOrphanCleanupTimers.values()) {
      clearTimeout(timer);
    }
    this.rdOrphanCleanupTimers.clear();
    this.activeRdSocketsBySession.clear();
    this.wsCountByIp.clear();
    this.preAuthWsCount = 0;
    this.preAuthWsCountByIp.clear();
    this.wsTickets.clear();

    if (this.unsubscribeOrchestrator) {
      this.unsubscribeOrchestrator();
      this.unsubscribeOrchestrator = null;
    }

    if (this.wss) {
      for (const client of this.wss.clients) {
        client.close(1000, "Server stopping");
      }
      this.wss.close();
      this.wss = null;
    }
    this.authenticatedWsClients.clear();

    if (this.rdWss) {
      for (const client of this.rdWss.clients) {
        client.close(1000, "Server stopping");
      }
      this.rdWss.close();
      this.rdWss = null;
    }
    if (this.macNodeWss) {
      for (const client of this.macNodeWss.clients) {
        client.close(1000, "Server stopping");
      }
      this.macNodeWss.close();
      this.macNodeWss = null;
    }
    this.orchestrator.remoteDesktop.closeAllSessions();

    if (this.httpServer) {
      const srv = this.httpServer;
      this.httpServer = null;
      srv.closeIdleConnections?.();
      srv.closeAllConnections?.();
      await new Promise<void>((resolve) => {
        srv.close(() => resolve());
      });
    }
  }

  private async handleHttpRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const rawOrigin = typeof req.headers.origin === "string" ? req.headers.origin : undefined;
    const trustedOrigin =
      isTrustedMobileWebOrigin(rawOrigin) ??
      (rawOrigin && this.publicOrigin && rawOrigin === this.publicOrigin ? rawOrigin : null);
    if (trustedOrigin) {
      res.setHeader("Access-Control-Allow-Origin", trustedOrigin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, PUT, DELETE, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, X-SapBot-Admin-Pin");
    }

    if (req.method === "OPTIONS") {
      res.writeHead(204, { "Cache-Control": "no-store" });
      res.end();
      return;
    }

    let url: URL;
    try {
      url = new URL(req.url ?? "/", "http://localhost");
    } catch {
      writeJson(res, 400, { error: "Malformed request URL" });
      return;
    }
    const pathname = url.pathname;
    const method = req.method ?? "GET";

    if (method === "GET" && pathname === "/health") {
      writeJson(res, 200, {
        ok: true,
        service: "sapbot-host-bridge",
        version: "0.2.0",
        paused: this.isPaused(),
      });
      return;
    }

    if (method === "GET" && pathname === "/api/descriptor") {
      if (!this.isNetworkRouteAllowed(req)) {
        writeJson(res, 403, {
          error: "Access restricted to private LAN/VPN when Private LAN mode is active.",
        });
        return;
      }
      writeJson(res, 200, this.getDescriptor());
      return;
    }

    if (method === "POST" && pathname === "/api/auth/setup") {
      if (!this.isNetworkRouteAllowed(req)) {
        writeJson(res, 403, {
          error: "Access restricted to private LAN/VPN when Private LAN mode is active.",
        });
        return;
      }
      const loginRate = this.checkLoginRateLimit(req);
      if (!loginRate.ok) {
        res.setHeader("Retry-After", String(loginRate.retryAfterSeconds));
        writeJson(res, 429, {
          error: `Too many authentication attempts. Retry in ${loginRate.retryAfterSeconds}s.`,
        });
        return;
      }
      if (this.orchestrator.db.hasAuthUsers()) {
        writeJson(res, 409, { error: "Owner account is already configured. Please log in instead." });
        return;
      }
      try {
        const body = AuthSetupInputSchema.parse(await readJsonBody(req));
        const clientIp = this.getClientIp(req);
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
        if (!this.hasValidBootstrapPairingToken(req, body.pairingToken) && !allowDirectLoopbackSetup) {
          this.recordLoginResult(req, false);
          writeJson(res, 401, {
            error: "Bootstrap pairing token is required to initialize the owner account.",
          });
          return;
        }
        const user = this.orchestrator.db.createAuthUser({
          username: body.username,
          password: body.password,
        });
        const session = this.orchestrator.db.createAuthDeviceSession({
          userId: user.id,
          deviceName: body.deviceName ?? "Primary Device",
          platform: body.platform ?? "unknown",
          status: "active",
          lastIp: clientIp,
        });
        this.recordLoginResult(req, true);
        this.orchestrator.db.appendAuditLog({
          actor: user.username,
          category: "security",
          action: "Owner Account Initialized",
          detail: `Created owner login "${user.username}" from ${clientIp} (${session.device.deviceName}).`,
        });
        writeJson(res, 201, {
          token: session.token,
          device: { ...session.device, current: true },
          pendingApproval: false,
          descriptor: this.getDescriptor(),
        });
      } catch (err) {
        this.recordLoginResult(req, false);
        if (err instanceof ZodError) {
          const summary = err.issues
            .map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`)
            .join("; ");
          writeJson(res, 400, { error: `Validation error: ${summary}` });
          return;
        }
        writeJson(res, 400, {
          error: err instanceof Error ? err.message : "Failed to initialize owner account.",
        });
      }
      return;
    }

    if (method === "POST" && pathname === "/api/auth/login") {
      if (!this.isNetworkRouteAllowed(req)) {
        writeJson(res, 403, {
          error: "Access restricted to private LAN/VPN when Private LAN mode is active.",
        });
        return;
      }
      const loginRate = this.checkLoginRateLimit(req);
      if (!loginRate.ok) {
        res.setHeader("Retry-After", String(loginRate.retryAfterSeconds));
        writeJson(res, 429, {
          error: `Too many failed login attempts. Try again in ${loginRate.retryAfterSeconds}s.`,
          retryAfterSeconds: loginRate.retryAfterSeconds,
        });
        return;
      }
      if (!this.orchestrator.db.hasAuthUsers()) {
        writeJson(res, 400, { error: "Owner account is not configured yet. Complete initial setup first." });
        return;
      }
      try {
        const body = AuthLoginInputSchema.parse(await readJsonBody(req));
        const user = await this.orchestrator.db.verifyAuthCredentialsAsync(body.username, body.password);
        const clientIp = this.getClientIp(req);
        if (!user) {
          this.recordLoginResult(req, false);
          this.orchestrator.db.appendAuditLog({
            actor: body.username.trim().toLowerCase() || "Unknown",
            category: "security",
            action: "Login Failed",
            detail: `Rejected login attempt for "${body.username}" from ${clientIp}.`,
          });
          const afterRate = this.checkLoginRateLimit(req);
          if (!afterRate.ok) {
            res.setHeader("Retry-After", String(afterRate.retryAfterSeconds));
            writeJson(res, 429, {
              error: `Invalid username or password. Locked for ${afterRate.retryAfterSeconds}s.`,
              retryAfterSeconds: afterRate.retryAfterSeconds,
            });
            return;
          }
          writeJson(res, 401, { error: "Invalid username or password." });
          return;
        }

        this.recordLoginResult(req, true);
        const requireApproval =
          this.orchestrator.db.getSetting(BRIDGE_REQUIRE_DEVICE_APPROVAL_KEY) === "true";
        const hasActiveDevice = this.orchestrator.db
          .listAuthDevices()
          .some((device) => device.status === "active" && device.expiresAt > new Date().toISOString());
        const shouldQueueApproval = requireApproval && hasActiveDevice;

        const session = this.orchestrator.db.createAuthDeviceSession({
          userId: user.id,
          deviceName: body.deviceName ?? "Mobile Device",
          platform: body.platform ?? "unknown",
          status: shouldQueueApproval ? "pending" : "active",
          lastIp: clientIp,
        });

        this.orchestrator.db.appendAuditLog({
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
            descriptor: this.getDescriptor(),
          });
          return;
        }

        writeJson(res, 200, {
          token: session.token,
          device: { ...session.device, current: true },
          pendingApproval: false,
          descriptor: this.getDescriptor(),
        });
      } catch (err) {
        this.recordLoginResult(req, false);
        if (err instanceof ZodError) {
          const summary = err.issues
            .map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`)
            .join("; ");
          writeJson(res, 400, { error: `Validation error: ${summary}` });
          return;
        }
        writeJson(res, 400, { error: err instanceof Error ? err.message : "Login failed." });
      }
      return;
    }

    // Public webhook trigger route (authenticates via Standard Webhooks HMAC, x-sapbot-signature, x-sapbot-secret, or ?secret=)
    const webhookHookMatch = pathname.match(/^\/webhooks\/([^/]+)$/);
    if (webhookHookMatch && method === "POST") {
      let slug: string;
      try {
        slug = decodeRouteParam(webhookHookMatch[1], "webhook slug");
      } catch {
        writeJson(res, 400, { ok: false, message: "Malformed webhook slug" });
        return;
      }
      const rate = this.checkWebhookRateLimit(req, slug);
      if (!rate.ok) {
        res.setHeader("Retry-After", String(rate.retryAfterSeconds));
        writeJson(res, 429, {
          ok: false,
          message: `Webhook rate limit exceeded. Retry after ${rate.retryAfterSeconds}s.`,
        });
        return;
      }
      const secretHeader =
        (typeof req.headers["x-sapbot-secret"] === "string" ? req.headers["x-sapbot-secret"] : null) ??
        url.searchParams.get("secret");
      const webhookId = typeof req.headers["webhook-id"] === "string" ? req.headers["webhook-id"] : null;
      const webhookTimestamp =
        typeof req.headers["webhook-timestamp"] === "string" ? req.headers["webhook-timestamp"] : null;
      const webhookSignature =
        typeof req.headers["webhook-signature"] === "string" ? req.headers["webhook-signature"] : null;
      const hmacSignature =
        typeof req.headers["x-sapbot-signature"] === "string" ? req.headers["x-sapbot-signature"] : null;

      let rawBodyText: string;
      try {
        rawBodyText = await readRawBody(req);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Invalid request body";
        writeJson(res, msg === "Request body too large" ? 413 : 400, { ok: false, message: msg });
        return;
      }

      const contentType = String(req.headers["content-type"] ?? "").toLowerCase();
      let payloadText = rawBodyText;
      if (rawBodyText.trim().length === 0) {
        payloadText = "{}";
      } else {
        try {
          const parsedJson: unknown = JSON.parse(rawBodyText);
          payloadText = typeof parsedJson === "string" ? parsedJson : JSON.stringify(parsedJson, null, 2);
        } catch {
          if (
            contentType.includes("application/json") ||
            contentType.includes("+json") ||
            (!webhookSignature && !hmacSignature && !secretHeader)
          ) {
            writeJson(res, 400, { ok: false, message: "Invalid JSON request body" });
            return;
          }
        }
      }

      const result = await this.orchestrator.triggerWebhookBySlug(slug, secretHeader, payloadText, {
        rawBody: rawBodyText,
        webhookId,
        webhookTimestamp,
        webhookSignature,
        hmacSignature,
      });
      const status = result.ok
        ? 202
        : result.message === "Invalid webhook secret"
          ? 401
          : result.message === "Webhook not found or disabled"
            ? 404
            : 400;
      writeJson(res, status, result);
      return;
    }

    const siteProxyMatch = pathname.match(/^\/api\/sites\/([^/]+)\/proxy(\/.*)?$/);
    if (siteProxyMatch && (method === "GET" || method === "HEAD")) {
      if (this.isPaused()) {
        const hostLabel = this.mode === "vps" ? "VPS host" : "host Mac";
        writeJson(res, 503, { error: `Mobile bridge is paused on the ${hostLabel}.` });
        return;
      }
      const siteId = decodeRouteParam(siteProxyMatch[1], "siteId");
      const rawSubPath = siteProxyMatch[2] || "/";
      const now = Date.now();
      this.pruneRateMap(this.sitePreviewTickets, (entry) => entry.expiresAt <= now);
      this.pruneRateMap(this.sitePreviewSessions, (entry) => entry.expiresAt <= now);

      const ticketParam = url.searchParams.get("ticket")?.trim() ?? "";
      if (ticketParam) {
        const ticketEntry = this.sitePreviewTickets.get(ticketParam);
        if (!ticketEntry || ticketEntry.siteId !== siteId || ticketEntry.expiresAt <= now) {
          writeJson(res, 403, { error: "Invalid or expired hosted site preview ticket." });
          return;
        }
        this.sitePreviewTickets.delete(ticketParam);
        const sessionId = randomBytes(24).toString("hex");
        this.sitePreviewSessions.set(sessionId, { siteId, expiresAt: now + 30 * 60_000 });
        const cleanLocation = `/api/sites/${encodeURIComponent(siteId)}/proxy${rawSubPath.startsWith("/") ? rawSubPath : `/${rawSubPath}`}`;
        const secureAttr = isHttpsRequest(req, this.trustProxy, this.publicUrl) ? "; Secure" : "";
        res.writeHead(302, {
          Location: cleanLocation,
          "Set-Cookie": `sapbot_site_preview=${sessionId}; Path=/api/sites/${encodeURIComponent(siteId)}/proxy; HttpOnly; SameSite=Lax${secureAttr}; Max-Age=1800`,
          "Cache-Control": "no-store",
        });
        res.end();
        return;
      }

      const cookieHeader = typeof req.headers.cookie === "string" ? req.headers.cookie : "";
      const cookieSessionMatch = cookieHeader.match(/(?:^|;\s*)sapbot_site_preview=([a-f0-9]+)/i);
      const cookieSessionId = cookieSessionMatch?.[1] ?? "";
      const sessionEntry = cookieSessionId ? this.sitePreviewSessions.get(cookieSessionId) : undefined;
      const hasCookieAccess = Boolean(
        sessionEntry && sessionEntry.siteId === siteId && sessionEntry.expiresAt > now,
      );
      if (!hasCookieAccess) {
        const authContext = this.authorizeHttpRequest(req, res);
        if (!authContext) {
          return;
        }
      }

      const site = this.orchestrator.listHostedSites().find((item) => item.id === siteId);
      if (!site) {
        writeJson(res, 404, { error: "Hosted site not found." });
        return;
      }
      if (site.status !== "running") {
        writeJson(res, 503, { error: "Hosted site is stopped. Start it first to preview." });
        return;
      }
      if (rawSubPath === "/" && !pathname.endsWith("/")) {
        res.writeHead(301, {
          Location: `${pathname}/${url.search}`,
        });
        res.end();
        return;
      }

      const listenPort = this.orchestrator.hostedSites.getListeningPort(site.id) ?? site.localPort;
      const targetUrl = `http://127.0.0.1:${listenPort}${rawSubPath}${url.search}`;
      try {
        const upstream = await fetch(targetUrl, {
          method,
          signal: AbortSignal.timeout(30_000),
        });
        const contentType = upstream.headers.get("content-type") ?? "application/octet-stream";
        const outHeaders: Record<string, string> = {
          "Content-Type": contentType,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        };
        const upstreamCsp = upstream.headers.get("content-security-policy");
        if (upstreamCsp) {
          outHeaders["Content-Security-Policy"] = upstreamCsp;
        } else {
          const mimeBase = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
          if (mimeBase === "image/svg+xml") {
            outHeaders["Content-Security-Policy"] = "sandbox";
          } else if (mimeBase === "text/html" || mimeBase === "application/xhtml+xml") {
            outHeaders["Content-Security-Policy"] = "sandbox allow-scripts allow-forms allow-popups";
          }
        }
        const contentLength = upstream.headers.get("content-length");
        if (contentLength && /^\d+$/.test(contentLength)) {
          outHeaders["Content-Length"] = contentLength;
        }
        res.writeHead(upstream.status, outHeaders);
        if (method === "HEAD" || !upstream.body) {
          await upstream.body?.cancel().catch(() => {});
          res.end();
        } else {
          await pipeline(Readable.fromWeb(upstream.body as never), res);
        }
      } catch (err) {
        if (!res.headersSent) {
          writeJson(res, 502, {
            error: `Failed to reach hosted site on host loopback: ${err instanceof Error ? err.message : String(err)}`,
          });
        } else {
          res.destroy();
        }
      }
      return;
    }

    const authContext = this.authorizeHttpRequest(req, res);
    if (!authContext) {
      return;
    }

    if (this.isPaused()) {
      const hasAdminPinHeader =
        typeof req.headers["x-sapbot-admin-pin"] === "string" &&
        req.headers["x-sapbot-admin-pin"].trim().length > 0;
      const canBypassPause =
        (method === "POST" && pathname === "/api/bridge/pause") ||
        (method === "GET" &&
          pathname === "/api/info" &&
          hasAdminPinHeader &&
          this.requireAdminPinHttp(req, res, "Inspect paused bridge info"));
      if (!canBypassPause) {
        if (!res.writableEnded) {
          const hostLabel = this.mode === "vps" ? "VPS host" : "host Mac";
          writeJson(res, 503, { error: `Mobile bridge is paused on the ${hostLabel}.` });
        }
        return;
      }
    }

    const buildInfoPayload = (
      info: HostBridgeInfo,
      extras?: Record<string, unknown>,
    ): Record<string, unknown> => ({
      hostName: info.hostName,
      port: info.port,
      lanUrls: info.lanUrls,
      primaryUrl: info.publicUrl ?? info.lanUrls[0] ?? `http://127.0.0.1:${info.port}`,
      publicUrl: info.publicUrl ?? null,
      mode: this.mode,
      platform: process.platform,
      workspaceRoot: this.orchestrator.workspaceManager.baseRoot,
      dbPath: this.orchestrator.db.path,
      paused: info.paused,
      adminPinConfigured: info.adminPinConfigured,
      environmentId: info.environmentId,
      authConfigured: this.orchestrator.db.hasAuthUsers(),
      currentDeviceId: authContext.deviceId,
      ...extras,
    });

    try {
      if (method === "GET" && pathname === "/api/info") {
        const info = await this.getInfo();
        writeJson(res, 200, buildInfoPayload(info));
        return;
      }

      if (method === "POST" && pathname === "/api/bridge/rotate-token") {
        if (!this.requireAdminPinHttp(req, res, "Rotate host bridge pairing token")) {
          return;
        }
        const freshToken = this.rotateToken();
        const hostLabel = this.mode === "vps" ? "VPS" : "host Mac";
        this.orchestrator.db.appendAuditLog({
          actor: "Owner",
          category: "bridge",
          action: "Rotate Bridge Pairing Token",
          detail: `Rotated pairing token on ${hostLabel}.`,
        });
        const info = await this.getInfo();
        writeJson(
          res,
          200,
          buildInfoPayload(info, {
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
        return;
      }

      if (method === "POST" && pathname === "/api/bridge/pause") {
        if (!this.requireAdminPinHttp(req, res, "Update host mobile bridge pause state")) {
          return;
        }
        const body = z.object({ paused: z.boolean() }).parse(await readJsonBody(req));
        this.setPaused(body.paused);
        const info = await this.getInfo();
        writeJson(res, 200, buildInfoPayload(info));
        return;
      }

      if (method === "GET" && pathname === "/api/fs/dirs") {
        if (!this.requireAdminPinHttp(req, res, "Browse host filesystem directories")) {
          return;
        }
        const requested = url.searchParams.get("path")?.trim() || this.orchestrator.workspaceManager.baseRoot;
        const resolved = realOrResolved(expandHome(requested));
        const allowedRoots = [
          this.orchestrator.workspaceManager.baseRoot,
          this.orchestrator.workspaceManager.sharedRoot,
          path.dirname(this.orchestrator.db.path),
          os.homedir(),
        ].map((root) => realOrResolved(root));
        const inAllowed = allowedRoots.some((root) => isWithinDir(resolved, root));
        if (!inAllowed || isProtectedInternalPath(resolved, this.orchestrator.workspaceManager.sharedRoot)) {
          writeJson(res, 403, {
            error: "Requested directory is outside allowed host workspace roots.",
          });
          return;
        }
        if (!existsSync(resolved) || !statSync(resolved).isDirectory()) {
          writeJson(res, 404, { error: "Directory not found on host." });
          return;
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
          workspaceRoot: this.orchestrator.workspaceManager.baseRoot,
          directories: entries,
        });
        return;
      }

      if (method === "POST" && pathname === "/api/auth/ws-ticket") {
        const ticket = this.issueWsTicket(authContext);
        if (!ticket) {
          writeJson(res, 429, { error: "Too many active WebSocket tickets. Try again shortly." });
          return;
        }
        writeJson(res, 200, ticket);
        return;
      }

      if (method === "POST" && pathname === "/api/auth/logout") {
        const token = this.extractBearerToken(req, false);
        const revoked = token ? this.orchestrator.db.revokeAuthDeviceByToken(token) : null;
        if (revoked) {
          this.disconnectDeviceSockets(revoked.id, "Logged out");
          this.orchestrator.db.appendAuditLog({
            actor: "Owner",
            category: "security",
            action: "Device Logged Out",
            detail: `Logged out device "${revoked.deviceName}" (${revoked.id}).`,
          });
        }
        writeJson(res, 200, { loggedOut: true, deviceId: revoked?.id ?? authContext.deviceId });
        return;
      }

      if (method === "GET" && pathname === "/api/auth/devices") {
        const devices = this.orchestrator.db.listAuthDevices().map((device) => ({
          ...device,
          current: device.id === authContext.deviceId,
        }));
        const requireApproval =
          this.orchestrator.db.getSetting(BRIDGE_REQUIRE_DEVICE_APPROVAL_KEY) === "true";
        writeJson(res, 200, { devices, requireApproval });
        return;
      }

      if (method === "PATCH" && pathname === "/api/auth/devices/policy") {
        if (!this.requireAdminPinHttp(req, res, "Update device approval policy")) {
          return;
        }
        const body = DeviceApprovalPolicyBodySchema.parse(await readJsonBody(req));
        this.orchestrator.db.setSetting(
          BRIDGE_REQUIRE_DEVICE_APPROVAL_KEY,
          body.requireApproval ? "true" : "false",
        );
        writeJson(res, 200, { requireApproval: body.requireApproval });
        return;
      }

      const deviceApproveMatch = pathname.match(/^\/api\/auth\/devices\/([^/]+)\/approve$/);
      if (deviceApproveMatch && method === "POST") {
        const deviceId = decodeRouteParam(deviceApproveMatch[1], "deviceId");
        if (!this.requireAdminPinHttp(req, res, `Approve device "${deviceId}"`)) {
          return;
        }
        const device = this.orchestrator.db.approveAuthDevice(deviceId);
        if (!device) {
          writeJson(res, 404, { error: "Device session not found" });
          return;
        }
        this.orchestrator.db.appendAuditLog({
          actor: "Owner",
          category: "security",
          action: "Device Session Approved",
          detail: `Approved device "${device.deviceName}" (${device.id}).`,
        });
        writeJson(res, 200, { device: { ...device, current: device.id === authContext.deviceId } });
        return;
      }

      const deviceDeleteMatch = pathname.match(/^\/api\/auth\/devices\/([^/]+)$/);
      if (deviceDeleteMatch && method === "DELETE") {
        const deviceId = decodeRouteParam(deviceDeleteMatch[1], "deviceId");
        if (!this.requireAdminPinHttp(req, res, `Revoke device "${deviceId}"`)) {
          return;
        }
        const device = this.orchestrator.db.revokeAuthDevice(deviceId);
        if (!device) {
          writeJson(res, 404, { error: "Device session not found" });
          return;
        }
        this.disconnectDeviceSockets(device.id, "Device access revoked");
        this.orchestrator.db.appendAuditLog({
          actor: "Owner",
          category: "security",
          action: "Device Session Revoked",
          detail: `Revoked device "${device.deviceName}" (${device.id}).`,
        });
        writeJson(res, 200, { device: { ...device, current: device.id === authContext.deviceId } });
        return;
      }

      if (method === "GET" && pathname === "/api/admin/pin-status") {
        writeJson(res, 200, { configured: this.hasAdminPin() });
        return;
      }

      if (pathname === "/api/admin/pin" && (method === "POST" || method === "DELETE")) {
        const hostLabel = this.mode === "vps" ? "VPS" : "host Mac";
        if (method === "POST") {
          const body = z
            .object({
              pin: z.string().trim().min(ADMIN_PIN_MIN_LENGTH).max(ADMIN_PIN_MAX_LENGTH),
              currentPin: z.string().optional(),
              ownerPassword: z.string().optional(),
            })
            .parse(await readJsonBody(req));
          if (this.hasAdminPin()) {
            const headerPin =
              typeof req.headers["x-sapbot-admin-pin"] === "string"
                ? req.headers["x-sapbot-admin-pin"].trim()
                : "";
            const check = this.verifyAdminPinValue(
              req,
              (body.currentPin ?? headerPin).trim(),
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
              return;
            }
          } else if (authContext.kind !== "master") {
            const rate = this.checkAdminPinRateLimit(req);
            if (!rate.ok) {
              res.setHeader("Retry-After", String(rate.retryAfterSeconds));
              writeJson(res, 429, {
                error: `Too many incorrect owner password attempts. Try again in ${rate.retryAfterSeconds}s.`,
                retryAfterSeconds: rate.retryAfterSeconds,
              });
              return;
            }
            const validOwnerPassword =
              typeof body.ownerPassword === "string" &&
              body.ownerPassword.length > 0 &&
              (await this.orchestrator.db.verifyOwnerPasswordAsync(body.ownerPassword));
            if (!validOwnerPassword) {
              const failure = this.recordAdminPinResult(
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
                return;
              }
              writeJson(res, 403, {
                error:
                  "Master pairing token or verified owner password is required to set the initial Remote Admin PIN.",
              });
              return;
            }
            this.recordAdminPinResult(req, true, "Set initial Remote Admin PIN");
          }
          this.setAdminPin(body.pin);
          writeJson(res, 200, { configured: true });
          return;
        }
        if (!this.requireAdminPinHttp(req, res, `Clear Remote Admin PIN on ${hostLabel}`)) {
          return;
        }
        this.clearAdminPin();
        writeJson(res, 200, { configured: false });
        return;
      }

      if (method === "GET" && pathname === "/api/providers") {
        const refreshFlag = url.searchParams.get("refresh") ?? url.searchParams.get("forceRefresh");
        const forceRefresh = refreshFlag === "1" || refreshFlag === "true";
        const providers = await this.orchestrator.listProviders({ forceRefresh });
        writeJson(res, 200, { providers });
        return;
      }

      if (pathname === "/api/settings/personal") {
        if (method === "GET") {
          writeJson(res, 200, { settings: this.orchestrator.getPersonalSettings() });
          return;
        }
        if (method === "PATCH" || method === "PUT") {
          const patch = PersonalSettingsPatchSchema.parse(await readJsonBody(req));
          const current = this.orchestrator.getPersonalSettings();
          const changesUpdatePolicy =
            (patch.allowRemoteUpdates !== undefined &&
              patch.allowRemoteUpdates !== current.allowRemoteUpdates) ||
            (patch.autoInstallUpdates !== undefined &&
              patch.autoInstallUpdates !== current.autoInstallUpdates);
          if (
            changesUpdatePolicy &&
            !this.requireAdminPinHttp(req, res, "Update remote software update policy")
          ) {
            return;
          }
          writeJson(res, 200, { settings: this.orchestrator.updatePersonalSettings(patch) });
          return;
        }
      }

      if (pathname === "/api/settings/server") {
        if (method === "GET") {
          writeJson(res, 200, { settings: this.orchestrator.getServerSettings() });
          return;
        }
        if (method === "PATCH" || method === "PUT") {
          const patch = ServerSettingsPatchSchema.parse(await readJsonBody(req));
          const current = this.orchestrator.getServerSettings();
          const hostLabel = this.mode === "vps" ? "VPS" : "host Mac";
          if (
            patch.remoteControlRequireApproval !== undefined &&
            patch.remoteControlRequireApproval !== current.remoteControlRequireApproval
          ) {
            if (!this.requireAdminPinHttp(req, res, `Update ${hostLabel} Remote Control approval policy`)) {
              return;
            }
          }
          if (patch.remoteDesktopEnabled === true && !current.remoteDesktopEnabled) {
            if (!this.requireAdminPinHttp(req, res, `Enable Remote Desktop on ${hostLabel}`)) {
              return;
            }
          }
          const changesPrivilegedServerConfig =
            (patch.customAcpAgents !== undefined &&
              JSON.stringify(patch.customAcpAgents) !== JSON.stringify(current.customAcpAgents)) ||
            (patch.customProviders !== undefined &&
              JSON.stringify(patch.customProviders) !== JSON.stringify(current.customProviders)) ||
            (patch.hostedSites !== undefined &&
              JSON.stringify(patch.hostedSites) !== JSON.stringify(current.hostedSites)) ||
            (patch.browserProfiles !== undefined &&
              JSON.stringify(patch.browserProfiles) !== JSON.stringify(current.browserProfiles));
          if (
            changesPrivilegedServerConfig &&
            !this.requireAdminPinHttp(req, res, "Update privileged server settings")
          ) {
            return;
          }
          if (patch.hostedSites !== undefined) {
            const agentWorkspaces = this.orchestrator.listAgents().map((item) => item.workspacePath);
            for (const site of patch.hostedSites) {
              if (
                !isSafeHostedSitePath(
                  site.directoryPath,
                  this.orchestrator.workspaceManager.baseRoot,
                  this.orchestrator.workspaceManager.sharedRoot,
                  agentWorkspaces,
                )
              ) {
                writeJson(res, 403, {
                  error:
                    "Hosted site directory must be inside a SapBot workspace and cannot expose sensitive host folders.",
                });
                return;
              }
            }
          }
          writeJson(res, 200, { settings: this.orchestrator.updateServerSettings(patch) });
          return;
        }
      }

      if (pathname === "/api/audit-logs") {
        if (method === "GET") {
          const rawLimit = url.searchParams.get("limit");
          const rawOffset = url.searchParams.get("offset");
          const rawCategory = url.searchParams.get("category")?.trim();
          const parsedLimit = rawLimit !== null ? Number(rawLimit) : undefined;
          const parsedOffset = rawOffset !== null ? Number(rawOffset) : undefined;
          if (
            (parsedLimit !== undefined && (!Number.isInteger(parsedLimit) || parsedLimit < 1)) ||
            (parsedOffset !== undefined && (!Number.isInteger(parsedOffset) || parsedOffset < 0))
          ) {
            writeJson(res, 400, { error: "Invalid limit or offset query parameter." });
            return;
          }
          const category = rawCategory ? AuditLogCategorySchema.parse(rawCategory) : undefined;
          const result = this.orchestrator.listAuditLogs({
            ...(parsedLimit !== undefined ? { limit: parsedLimit } : {}),
            ...(parsedOffset !== undefined ? { offset: parsedOffset } : {}),
            ...(category ? { category } : {}),
          });
          writeJson(res, 200, result);
          return;
        }
        if (method === "DELETE") {
          if (!this.requireAdminPinHttp(req, res, "Clear security audit logs")) {
            return;
          }
          const cleared = this.orchestrator.clearAuditLogs();
          writeJson(res, 200, { cleared });
          return;
        }
      }

      if (method === "GET" && pathname === "/api/system/metrics") {
        writeJson(res, 200, { metrics: this.orchestrator.getSystemMetrics() });
        return;
      }

      if (method === "GET" && pathname === "/api/agents") {
        writeJson(res, 200, { agents: this.orchestrator.listAgents() });
        return;
      }

      if (method === "POST" && pathname === "/api/agents") {
        const parsed = CreateAgentInputSchema.parse(await readJsonBody(req));
        const serverCfg = this.orchestrator.getServerSettings();
        const providerId = parsed.providerId;
        const isPrivilegedProvider =
          typeof providerId === "string" &&
          (providerId === "custom-acp" ||
            providerId.startsWith("custom:") ||
            providerId.startsWith("acp:") ||
            serverCfg.customAcpAgents.some((item) => item.id === providerId) ||
            serverCfg.customProviders.some((item) => item.id === providerId));
        const needsAdminPin =
          parsed.permissionMode === "full-access" ||
          Boolean(parsed.customCommand?.trim()) ||
          Boolean(parsed.workspacePath?.trim()) ||
          isPrivilegedProvider;
        if (
          needsAdminPin &&
          !this.requireAdminPinHttp(
            req,
            res,
            `Create privileged agent "${parsed.name}" (${parsed.permissionMode})`,
          )
        ) {
          return;
        }
        const agent = this.orchestrator.createAgent(parsed);
        writeJson(res, 201, { agent });
        return;
      }

      const agentMatch = pathname.match(/^\/api\/agents\/([^/]+)$/);
      if (agentMatch) {
        const agentId = decodeRouteParam(agentMatch[1], "agentId");
        if (method === "PATCH") {
          const body = JsonRecordSchema.parse(await readJsonBody(req));
          const parsed = UpdateAgentInputSchema.parse({ ...body, id: agentId });
          const existing = this.orchestrator.listAgents().find((item) => item.id === agentId);
          if (!existing) {
            writeJson(res, 404, { error: "Agent not found" });
            return;
          }
          const elevatesToFullAccess =
            parsed.permissionMode === "full-access" && existing.permissionMode !== "full-access";
          const enablesComputerUse = parsed.computerUse === true && !existing.computerUse;
          const changesAllowedFolders =
            parsed.allowedFolders !== undefined &&
            !stringArraysEqual(parsed.allowedFolders, existing.allowedFolders);
          const changesExcludedFolders =
            parsed.excludedFolders !== undefined &&
            !stringArraysEqual(parsed.excludedFolders, existing.excludedFolders);
          const changesCustomCommand =
            parsed.customCommand !== undefined &&
            (parsed.customCommand ?? null) !== (existing.customCommand ?? null);
          const changesFullAccessSystemPrompt =
            (existing.permissionMode === "full-access" || parsed.permissionMode === "full-access") &&
            parsed.systemPrompt !== undefined &&
            parsed.systemPrompt !== existing.systemPrompt;
          const weakensExecutionSandbox =
            existing.executionSandbox === "docker" && parsed.executionSandbox === "host";
          const serverCfg = this.orchestrator.getServerSettings();
          const switchesToPrivilegedProvider =
            parsed.providerId !== undefined &&
            parsed.providerId !== existing.providerId &&
            (parsed.providerId === "custom-acp" ||
              parsed.providerId.startsWith("custom:") ||
              parsed.providerId.startsWith("acp:") ||
              serverCfg.customAcpAgents.some((item) => item.id === parsed.providerId) ||
              serverCfg.customProviders.some((item) => item.id === parsed.providerId));

          if (
            (elevatesToFullAccess ||
              enablesComputerUse ||
              changesAllowedFolders ||
              changesExcludedFolders ||
              changesCustomCommand ||
              changesFullAccessSystemPrompt ||
              weakensExecutionSandbox ||
              switchesToPrivilegedProvider) &&
            !this.requireAdminPinHttp(req, res, `Update privileged settings on agent "${existing.name}"`)
          ) {
            return;
          }

          const agent = this.orchestrator.updateAgent(parsed);
          writeJson(res, 200, { agent });
          return;
        }
        if (method === "DELETE") {
          if (!this.requireAdminPinHttp(req, res, `Delete agent "${agentId}"`)) {
            return;
          }
          const deleted = this.orchestrator.deleteAgent(agentId);
          writeJson(res, deleted ? 200 : 404, { deleted });
          return;
        }
      }

      const threadsMatch = pathname.match(/^\/api\/agents\/([^/]+)\/threads$/);
      if (threadsMatch) {
        const agentId = decodeRouteParam(threadsMatch[1], "agentId");
        if (method === "GET") {
          writeJson(res, 200, { threads: this.orchestrator.listThreads(agentId) });
          return;
        }
        if (method === "POST") {
          const body = CreateThreadBodySchema.parse(await readJsonBody(req));
          const thread = this.orchestrator.createThread(agentId, body.title);
          writeJson(res, 201, { thread });
          return;
        }
      }

      const threadMsgsMatch = pathname.match(/^\/api\/threads\/([^/]+)\/messages$/);
      if (threadMsgsMatch && method === "GET") {
        const threadId = decodeRouteParam(threadMsgsMatch[1], "threadId");
        writeJson(res, 200, { messages: this.orchestrator.listMessages(threadId) });
        return;
      }

      const threadItemMatch = pathname.match(/^\/api\/threads\/([^/]+)$/);
      if (threadItemMatch) {
        const threadId = decodeRouteParam(threadItemMatch[1], "threadId");
        if (method === "PATCH") {
          const body = RenameThreadBodySchema.parse(await readJsonBody(req));
          const thread = this.orchestrator.renameThread(threadId, body.title);
          writeJson(res, 200, { thread });
          return;
        }
        if (method === "DELETE") {
          const deleted = this.orchestrator.deleteThread(threadId);
          writeJson(res, deleted ? 200 : 404, { deleted });
          return;
        }
      }

      const msgItemMatch = pathname.match(/^\/api\/messages\/([^/]+)$/);
      if (msgItemMatch && method === "DELETE") {
        const messageId = decodeRouteParam(msgItemMatch[1], "messageId");
        const deleted = this.orchestrator.deleteMessage(messageId);
        writeJson(res, deleted ? 200 : 404, { deleted });
        return;
      }

      const sideQuestionMatch = pathname.match(/^\/api\/agents\/([^/]+)\/side-question$/);
      if (sideQuestionMatch && method === "POST") {
        const agentId = decodeRouteParam(sideQuestionMatch[1], "agentId");
        const body = SideQuestionBodySchema.parse(await readJsonBody(req));
        const answer = await this.orchestrator.askSideQuestion(agentId, body.question, body.threadId);
        writeJson(res, 200, { answer });
        return;
      }

      const queueMatch = pathname.match(/^\/api\/agents\/([^/]+)\/queue$/);
      if (queueMatch && method === "GET") {
        const agentId = decodeRouteParam(queueMatch[1], "agentId");
        writeJson(res, 200, { items: this.orchestrator.listQueue(agentId) });
        return;
      }

      const queueItemMatch = pathname.match(/^\/api\/queue\/([^/]+)$/);
      if (queueItemMatch) {
        const itemId = decodeRouteParam(queueItemMatch[1], "itemId");
        if (method === "DELETE") {
          const result = this.orchestrator.cancelQueueItem(itemId);
          writeJson(res, result ? 200 : 404, { cancelled: Boolean(result) });
          return;
        }
        if (method === "PATCH") {
          const body = UpdateQueuePromptBodySchema.parse(await readJsonBody(req));
          const item = this.orchestrator.updateQueueItem(itemId, body.prompt);
          writeJson(res, item ? 200 : 404, { item });
          return;
        }
      }

      const steerQueueMatch = pathname.match(/^\/api\/queue\/([^/]+)\/steer$/);
      if (steerQueueMatch && method === "POST") {
        const itemId = decodeRouteParam(steerQueueMatch[1], "itemId");
        const steered = await this.orchestrator.steerQueueItemNow(itemId);
        writeJson(res, steered ? 200 : 404, { steered });
        return;
      }

      if (pathname === "/api/attachments/stage" && method === "POST") {
        const body = StageAttachmentBodySchema.parse(await readJsonBody(req, 12 * 1024 * 1024));
        const attachment = await this.orchestrator.stageTempAttachment(
          body.fileName,
          body.content,
          body.isText,
        );
        writeJson(res, 201, { attachment });
        return;
      }

      if (pathname === "/api/media" && method === "GET") {
        const rawPath = url.searchParams.get("path") ?? "";
        const safePath = resolveSafeBridgeMediaPath(
          rawPath,
          [this.orchestrator.workspaceManager.baseRoot, this.orchestrator.workspaceManager.sharedRoot],
          this.orchestrator.workspaceManager.sharedRoot,
          this.mode === "local",
        );
        if (!safePath) {
          writeJson(res, 404, { error: "Media file not found or forbidden" });
          return;
        }
        const stat = statSync(safePath);
        if (!stat.isFile() || stat.size > 25 * 1024 * 1024) {
          writeJson(res, 413, { error: "Media file invalid or exceeds size limit" });
          return;
        }
        const isSvg = path.extname(safePath).toLowerCase() === ".svg";
        const headers: Record<string, string> = {
          "Content-Type": guessBridgeMediaMime(safePath),
          "Content-Length": String(stat.size),
          "Cache-Control": "private, max-age=60",
          "X-Content-Type-Options": "nosniff",
        };
        if (isSvg) {
          headers["Content-Security-Policy"] = "sandbox";
          headers["Content-Disposition"] = "attachment";
        }
        res.writeHead(200, headers);
        const stream = createReadStream(safePath);
        const destroyStream = () => {
          if (!stream.destroyed) {
            stream.destroy();
          }
        };
        res.on("close", destroyStream);
        req.on("aborted", destroyStream);
        stream.on("error", () => {
          if (!res.headersSent) {
            writeJson(res, 500, { error: "Failed to read media file" });
          } else {
            res.destroy();
          }
        });
        stream.pipe(res);
        return;
      }

      const sendMsgMatch = pathname.match(/^\/api\/agents\/([^/]+)\/messages$/);
      if (sendMsgMatch && method === "POST") {
        const agentId = decodeRouteParam(sendMsgMatch[1], "agentId");
        const body = JsonRecordSchema.parse(await readJsonBody(req));
        const parsed = SendMessageInputSchema.parse({ ...body, agentId });
        const targetAgent = this.orchestrator.listAgents().find((item) => item.id === agentId);
        if (!targetAgent) {
          writeJson(res, 404, { error: "Agent not found" });
          return;
        }
        if (!this.validateAuthorizedAttachmentPaths(res, parsed.attachmentPaths, targetAgent)) {
          return;
        }
        const result = await this.orchestrator.sendMessage(parsed);
        writeJson(res, 202, result);
        return;
      }

      const abortMatch = pathname.match(/^\/api\/agents\/([^/]+)\/abort$/);
      if (abortMatch && method === "POST") {
        const agentId = decodeRouteParam(abortMatch[1], "agentId");
        const aborted = this.orchestrator.abortAgent(agentId);
        writeJson(res, 200, { aborted });
        return;
      }

      const clearErrorMatch = pathname.match(/^\/api\/agents\/([^/]+)\/clear-error$/);
      if (clearErrorMatch && method === "POST") {
        const agentId = decodeRouteParam(clearErrorMatch[1], "agentId");
        const agent = this.orchestrator.clearAgentError(agentId);
        if (!agent) {
          writeJson(res, 404, { error: "Agent not found" });
          return;
        }
        writeJson(res, 200, { agent });
        return;
      }

      const filesMatch = pathname.match(/^\/api\/agents\/([^/]+)\/files$/);
      if (filesMatch && method === "GET") {
        const agentId = decodeRouteParam(filesMatch[1], "agentId");
        const targetAgent = this.orchestrator.listAgents().find((item) => item.id === agentId);
        if (!targetAgent) {
          writeJson(res, 404, { error: "Agent not found" });
          return;
        }
        const subPath = url.searchParams.get("subPath") ?? undefined;
        const files = this.orchestrator.listFiles(agentId, subPath);
        writeJson(res, 200, { files });
        return;
      }

      const filePreviewMatch = pathname.match(/^\/api\/agents\/([^/]+)\/file$/);
      if (filePreviewMatch && method === "GET") {
        const agentId = decodeRouteParam(filePreviewMatch[1], "agentId");
        const targetAgent = this.orchestrator.listAgents().find((item) => item.id === agentId);
        if (!targetAgent) {
          writeJson(res, 404, { error: "Agent not found" });
          return;
        }
        const relPath = url.searchParams.get("path") ?? "";
        const preview = this.orchestrator.readFilePreview(agentId, relPath);
        writeJson(res, 200, { preview });
        return;
      }

      const memoriesMatch = pathname.match(/^\/api\/agents\/([^/]+)\/memories$/);
      if (memoriesMatch) {
        const agentId = decodeRouteParam(memoriesMatch[1], "agentId");
        if (method === "GET") {
          writeJson(res, 200, { memories: this.orchestrator.listMemories(agentId) });
          return;
        }
        if (method === "POST") {
          const body = JsonRecordSchema.parse(await readJsonBody(req));
          const parsed = CreateMemoryInputSchema.parse({ ...body, agentId });
          const memory = this.orchestrator.createMemory(parsed);
          writeJson(res, 201, { memory });
          return;
        }
      }

      const deleteMemMatch = pathname.match(/^\/api\/memories\/([^/]+)$/);
      if (deleteMemMatch && method === "DELETE") {
        const memoryId = decodeRouteParam(deleteMemMatch[1], "memoryId");
        const deleted = this.orchestrator.deleteMemory(memoryId);
        writeJson(res, deleted ? 200 : 404, { deleted });
        return;
      }

      const routinesMatch = pathname.match(/^\/api\/agents\/([^/]+)\/routines$/);
      if (routinesMatch && method === "GET") {
        const agentId = decodeRouteParam(routinesMatch[1], "agentId");
        writeJson(res, 200, { routines: this.orchestrator.listRoutines(agentId) });
        return;
      }

      const credMatch = pathname.match(/^\/api\/providers\/([^/]+)\/credential$/);
      if (credMatch && method === "PUT") {
        const providerId = AnyProviderIdSchema.parse(decodeRouteParam(credMatch[1], "providerId"));
        const body = PutCredentialBodySchema.parse(await readJsonBody(req));
        if (!this.requireAdminPinHttp(req, res, `Update credential for provider ${providerId}`)) {
          return;
        }
        const summary = this.orchestrator.saveCredential({
          providerId,
          apiKey: body.apiKey === null ? "" : body.apiKey,
          baseUrl: body.baseUrl === null ? "" : body.baseUrl,
          defaultModel: body.defaultModel === null ? "" : body.defaultModel,
        });
        writeJson(res, 200, { credential: summary });
        return;
      }

      // ---- Channels, Workflows, MCP, Compaction, Browser, Voice & Diagnostics ----

      if (pathname === "/api/channels" && method === "GET") {
        writeJson(res, 200, { channels: this.orchestrator.listChannels() });
        return;
      }

      if (pathname === "/api/channels" && method === "POST") {
        if (!this.requireAdminPinHttp(req, res, "Create channel")) {
          return;
        }
        const parsed = CreateChannelInputSchema.parse(await readJsonBody(req));
        const channel = this.orchestrator.createChannel(parsed);
        writeJson(res, 201, { channel });
        return;
      }

      const channelMsgsMatch = pathname.match(/^\/api\/channels\/([^/]+)\/messages$/);
      if (channelMsgsMatch) {
        const channelId = decodeRouteParam(channelMsgsMatch[1], "channelId");
        if (method === "GET") {
          writeJson(res, 200, { messages: this.orchestrator.listChannelMessages(channelId) });
          return;
        }
        if (method === "POST") {
          if (!this.requireAdminPinHttp(req, res, `Post message to channel "${channelId}"`)) {
            return;
          }
          const body = JsonRecordSchema.parse(await readJsonBody(req));
          const parsed = SendChannelMessageInputSchema.parse({ ...body, channelId });
          const targetAgent = parsed.targetAgentId
            ? (this.orchestrator.listAgents().find((item) => item.id === parsed.targetAgentId) ?? null)
            : null;
          if (!this.validateAuthorizedAttachmentPaths(res, parsed.attachmentPaths, targetAgent)) {
            return;
          }
          const message = await this.orchestrator.sendChannelMessage(parsed);
          writeJson(res, 201, { message });
          return;
        }
      }

      const compactMatch = pathname.match(/^\/api\/threads\/([^/]+)\/compact$/);
      if (compactMatch && method === "POST") {
        const threadId = decodeRouteParam(compactMatch[1], "threadId");
        const thread = this.orchestrator.compactThread(threadId);
        writeJson(res, 200, { thread });
        return;
      }

      const branchMatch = pathname.match(/^\/api\/threads\/([^/]+)\/branch$/);
      if (branchMatch && method === "POST") {
        const threadId = decodeRouteParam(branchMatch[1], "threadId");
        const body = BranchThreadBodySchema.parse(await readJsonBody(req));
        const thread = this.orchestrator.branchThread(threadId, body.upToMessageId, body.title);
        writeJson(res, 201, { thread });
        return;
      }

      const pinMatch = pathname.match(/^\/api\/messages\/([^/]+)\/pin$/);
      if (pinMatch && method === "POST") {
        const messageId = decodeRouteParam(pinMatch[1], "messageId");
        const message = this.orchestrator.toggleMessagePin(messageId);
        writeJson(res, message ? 200 : 404, { message });
        return;
      }

      const reactMatch = pathname.match(/^\/api\/messages\/([^/]+)\/react$/);
      if (reactMatch && method === "POST") {
        const messageId = decodeRouteParam(reactMatch[1], "messageId");
        const body = ReactMessageBodySchema.parse(await readJsonBody(req));
        const message = this.orchestrator.toggleMessageReaction(
          messageId,
          body.emoji || "👍",
          body.actor || "mobile",
        );
        writeJson(res, message ? 200 : 404, { message });
        return;
      }

      if (pathname === "/api/workflows" && method === "GET") {
        writeJson(res, 200, {
          workflows: this.orchestrator.listWorkflows(),
          runs: this.orchestrator.listWorkflowRuns(),
        });
        return;
      }

      if (pathname === "/api/workflows" && method === "POST") {
        const parsed = CreateWorkflowInputSchema.parse(await readJsonBody(req));
        if (!this.requireAdminPinHttp(req, res, `Create workflow "${parsed.name}"`)) {
          return;
        }
        const workflow = this.orchestrator.createWorkflow(parsed);
        writeJson(res, 201, { workflow });
        return;
      }

      const wfRunMatch = pathname.match(/^\/api\/workflows\/([^/]+)\/run$/);
      if (wfRunMatch && method === "POST") {
        const workflowId = decodeRouteParam(wfRunMatch[1], "workflowId");
        const body = RunWorkflowBodySchema.parse(await readJsonBody(req));
        if (!this.requireAdminPinHttp(req, res, `Run workflow "${workflowId}"`)) {
          return;
        }
        const run = await this.orchestrator.runWorkflow(workflowId, body.input ?? "");
        writeJson(res, 202, { run });
        return;
      }

      if (pathname === "/api/mcp/servers" && method === "GET") {
        writeJson(res, 200, { servers: this.orchestrator.listMcpServers() });
        return;
      }

      if (pathname === "/api/mcp/call" && method === "POST") {
        const parsed = CallMcpToolInputSchema.parse(await readJsonBody(req));
        if (!this.requireAdminPinHttp(req, res, `Call MCP tool ${parsed.serverId}/${parsed.toolName}`)) {
          return;
        }
        const result = await this.orchestrator.callMcpTool(parsed);
        writeJson(res, 200, result);
        return;
      }

      if (pathname === "/api/browser/state" && method === "GET") {
        const state = await this.orchestrator.getBrowserState();
        writeJson(res, 200, { state });
        return;
      }

      if (pathname === "/api/browser/action" && method === "POST") {
        const parsed = BrowserActionInputSchema.parse(await readJsonBody(req));
        if (!this.requireAdminPinHttp(req, res, `Execute browser action ${parsed.action}`)) {
          return;
        }
        const result = await this.orchestrator.executeBrowserAction(parsed);
        writeJson(res, 200, result);
        return;
      }

      if (pathname === "/api/browser/takeover" && method === "POST") {
        const parsed = BrowserTakeoverBodySchema.parse(await readJsonBody(req));
        if (!this.requireAdminPinHttp(req, res, `Set browser takeover enabled=${parsed.enabled}`)) {
          return;
        }
        const state = await this.orchestrator.setBrowserTakeover(parsed.enabled, parsed.tabId);
        writeJson(res, 200, { state });
        return;
      }

      if (pathname === "/api/browser/recorder/start" && method === "POST") {
        const parsed = BrowserTabBodySchema.parse(await readJsonBody(req));
        if (!this.requireAdminPinHttp(req, res, "Start browser recorder")) {
          return;
        }
        const state = await this.orchestrator.startBrowserRecorder(parsed.tabId);
        writeJson(res, 200, { state });
        return;
      }

      if (pathname === "/api/browser/recorder/stop" && method === "POST") {
        const parsed = BrowserTabBodySchema.parse(await readJsonBody(req));
        if (!this.requireAdminPinHttp(req, res, "Stop browser recorder")) {
          return;
        }
        const result = await this.orchestrator.stopBrowserRecorder(parsed.tabId);
        writeJson(res, 200, result);
        return;
      }

      if (pathname === "/api/browser/frame" && method === "GET") {
        const tabId = url.searchParams.get("tabId") || undefined;
        const qualityRaw = url.searchParams.get("quality");
        const quality =
          qualityRaw !== null && qualityRaw.trim() !== "" && Number.isFinite(Number(qualityRaw))
            ? Number(qualityRaw)
            : undefined;
        const frame = await this.orchestrator.captureBrowserFrame(
          tabId,
          quality !== undefined ? { quality } : undefined,
        );
        writeJson(res, 200, frame);
        return;
      }

      if (pathname === "/api/browser/input" && method === "POST") {
        const parsed = BrowserViewerInputSchema.parse(await readJsonBody(req));
        if (!this.requireAdminPinHttp(req, res, `Dispatch browser viewer ${parsed.type} input`)) {
          return;
        }
        const result = await this.orchestrator.dispatchBrowserInput(parsed);
        writeJson(res, 200, result);
        return;
      }

      if (pathname === "/api/voice/status" && method === "GET") {
        const status = await this.orchestrator.getVoiceStatus();
        writeJson(res, 200, status);
        return;
      }

      if (pathname === "/api/voice/speak" && method === "POST") {
        const body = VoiceSpeakBodySchema.parse(await readJsonBody(req));
        const result = await this.orchestrator.speakText(body.text);
        writeJson(res, 200, result);
        return;
      }

      if (pathname === "/api/voice/synthesize" && method === "POST") {
        const body = VoiceSpeakBodySchema.parse(await readJsonBody(req));
        const result = await this.orchestrator.synthesizeSpeechAudio(body.text);
        writeJson(res, 200, result);
        return;
      }

      if (pathname === "/api/voice/stop" && method === "POST") {
        const result = this.orchestrator.stopSpeaking();
        writeJson(res, 200, result);
        return;
      }

      if (pathname === "/api/voice/transcribe" && method === "POST") {
        const body = VoiceTranscribeInputSchema.parse(await readJsonBody(req, 12 * 1024 * 1024));
        const result = await this.orchestrator.transcribeAudio(body);
        writeJson(res, 200, result);
        return;
      }

      if (pathname === "/api/accounts" && method === "GET") {
        const providerId = url.searchParams.get("providerId") ?? undefined;
        writeJson(res, 200, { accounts: this.orchestrator.listProviderAccounts(providerId) });
        return;
      }

      if (pathname === "/api/accounts" && method === "POST") {
        const parsed = CreateProviderAccountInputSchema.parse(await readJsonBody(req));
        if (
          !this.requireAdminPinHttp(
            req,
            res,
            `Create provider account "${parsed.label}" (${parsed.providerId})`,
          )
        ) {
          return;
        }
        const account = this.orchestrator.createProviderAccount(parsed);
        writeJson(res, 201, { account });
        return;
      }

      if (pathname === "/api/accounts/sync" && method === "POST") {
        if (!this.requireAdminPinHttp(req, res, "Sync discovered CLI accounts")) {
          return;
        }
        this.orchestrator.syncDiscoveredCliAccounts();
        const accounts = await this.orchestrator.refreshProviderAccountsUsage(true);
        writeJson(res, 200, { accounts });
        return;
      }

      if (pathname === "/api/providers/sign-in" && method === "POST") {
        const body = SignInBodySchema.parse(await readJsonBody(req));
        const options = SignInProviderOptionsPatchSchema.parse(body.options ?? body);
        if (!this.requireAdminPinHttp(req, res, `Sign in provider ${body.providerId}`)) {
          return;
        }
        const result = await this.orchestrator.signInProvider(body.providerId, options);
        writeJson(res, 200, result);
        return;
      }

      if (pathname === "/api/providers/auth-flows" && method === "GET") {
        const providerId = url.searchParams.get("providerId")?.trim();
        if (providerId) {
          writeJson(res, 200, { flow: this.orchestrator.getProviderAuthFlow(providerId) });
        } else {
          writeJson(res, 200, { flows: this.orchestrator.listProviderAuthFlows() });
        }
        return;
      }

      if (pathname === "/api/providers/auth-callback" && method === "POST") {
        const parsed = SubmitProviderAuthCallbackInputSchema.parse(await readJsonBody(req));
        if (
          !this.requireAdminPinHttp(req, res, `Submit provider auth callback "${parsed.providerIdOrFlowId}"`)
        ) {
          return;
        }
        const result = await this.orchestrator.submitProviderAuthCallback(
          parsed.providerIdOrFlowId,
          parsed.callbackUrlOrCode,
        );
        writeJson(res, 200, result);
        return;
      }

      if (pathname === "/api/providers/auth-cancel" && method === "POST") {
        const body = z
          .object({ providerIdOrFlowId: z.string().trim().min(1).max(160) })
          .parse(await readJsonBody(req));
        if (!this.requireAdminPinHttp(req, res, `Cancel provider auth flow "${body.providerIdOrFlowId}"`)) {
          return;
        }
        const flow = this.orchestrator.cancelProviderAuthFlow(body.providerIdOrFlowId);
        writeJson(res, 200, { flow });
        return;
      }

      if (pathname === "/api/providers/sign-out" && method === "POST") {
        const body = SignOutBodySchema.parse(await readJsonBody(req));
        if (!this.requireAdminPinHttp(req, res, `Sign out provider ${body.providerId}`)) {
          return;
        }
        const result = await this.orchestrator.signOutProvider(body.providerId, body.accountId);
        writeJson(res, 200, result);
        return;
      }

      const acctActivateMatch = pathname.match(/^\/api\/accounts\/([^/]+)\/activate$/);
      if (acctActivateMatch && method === "POST") {
        const id = decodeRouteParam(acctActivateMatch[1], "accountId");
        if (!this.requireAdminPinHttp(req, res, `Activate provider account "${id}"`)) {
          return;
        }
        const account = this.orchestrator.activateProviderAccount(id);
        writeJson(res, account ? 200 : 404, { account });
        return;
      }

      const acctDeleteMatch = pathname.match(/^\/api\/accounts\/([^/]+)$/);
      if (acctDeleteMatch && method === "DELETE") {
        const id = decodeRouteParam(acctDeleteMatch[1], "accountId");
        if (!this.requireAdminPinHttp(req, res, `Delete provider account "${id}"`)) {
          return;
        }
        const deleted = this.orchestrator.deleteProviderAccount(id);
        writeJson(res, deleted ? 200 : 404, { deleted });
        return;
      }

      if (pathname === "/api/interactions" && method === "GET") {
        const agentId = url.searchParams.get("agentId") ?? undefined;
        writeJson(res, 200, { interactions: this.orchestrator.listInteractions(agentId) });
        return;
      }

      if (pathname === "/api/interactions/resolve" && method === "POST") {
        const parsed = ResolveInteractionInputSchema.parse(await readJsonBody(req));
        const pending = this.orchestrator.listInteractions().find((item) => item.id === parsed.interactionId);
        if (
          pending &&
          ((pending.kind === "permission" && pending.toolName === "remote_desktop") ||
            pending.threadId === "remote-desktop")
        ) {
          writeJson(res, 403, {
            error: "Remote Desktop approval must be resolved on the host Mac.",
          });
          return;
        }
        if (
          pending &&
          pending.kind === "permission" &&
          (pending.toolName === "computer_use" || (pending.toolName?.startsWith("mac_node_") ?? false)) &&
          !this.requireAdminPinHttp(req, res, `Resolve privileged permission for "${pending.toolName}"`)
        ) {
          return;
        }
        const resolved = this.orchestrator.resolveInteraction(parsed);
        writeJson(res, resolved ? 200 : 404, { interaction: resolved });
        return;
      }

      if (pathname === "/api/usage" && method === "GET") {
        const days = Number(url.searchParams.get("days") ?? 30) || 30;
        const refresh = url.searchParams.get("refresh") === "1" || url.searchParams.get("refresh") === "true";
        const summary = await this.orchestrator.refreshUsageSummary(days, refresh);
        writeJson(res, 200, { summary });
        return;
      }

      if (pathname === "/api/usage/refresh" && method === "POST") {
        const days = Number(url.searchParams.get("days") ?? 30) || 30;
        const summary = await this.orchestrator.refreshUsageSummary(days, true);
        writeJson(res, 200, { summary });
        return;
      }

      if (pathname === "/api/agent-data/tables" && method === "GET") {
        writeJson(res, 200, { tables: this.orchestrator.listAgentDataTables() });
        return;
      }

      if (pathname === "/api/agent-data/query" && method === "POST") {
        const body = AgentDataQueryBodySchema.parse(await readJsonBody(req));
        if (!this.requireAdminPinHttp(req, res, "Execute Agent Data SQL query")) {
          return;
        }
        const result = this.orchestrator.queryAgentData(body.sql, body.params ?? []);
        writeJson(res, 200, result);
        return;
      }

      if (pathname === "/api/diagnostics" && method === "GET") {
        writeJson(res, 200, this.orchestrator.exportDiagnostics());
        return;
      }

      const threadHideMatch = pathname.match(/^\/api\/threads\/([^/]+)\/hidden$/);
      if (threadHideMatch && method === "POST") {
        const id = decodeRouteParam(threadHideMatch[1], "threadId");
        const body = ThreadHiddenBodySchema.parse(await readJsonBody(req));
        const thread = this.orchestrator.setThreadHidden(id, body.hidden);
        writeJson(res, 200, { thread });
        return;
      }

      const threadPinMatch = pathname.match(/^\/api\/threads\/([^/]+)\/pin$/);
      if (threadPinMatch && method === "POST") {
        const id = decodeRouteParam(threadPinMatch[1], "threadId");
        const body = ThreadPinBodySchema.parse(await readJsonBody(req));
        const thread = this.orchestrator.setThreadPinned(id, body.pinned);
        writeJson(res, 200, { thread });
        return;
      }

      if (pathname === "/api/prompts" && method === "GET") {
        writeJson(res, 200, { prompts: this.orchestrator.listPromptTemplates() });
        return;
      }

      if (pathname === "/api/prompts" && method === "POST") {
        const parsed = CreatePromptTemplateInputSchema.parse(await readJsonBody(req));
        const prompt = this.orchestrator.createPromptTemplate(parsed);
        writeJson(res, 201, { prompt });
        return;
      }

      const promptPatchMatch = pathname.match(/^\/api\/prompts\/([^/]+)$/);
      if (promptPatchMatch && method === "PATCH") {
        const id = decodeRouteParam(promptPatchMatch[1], "promptId");
        const body = JsonRecordSchema.parse(await readJsonBody(req));
        const parsed = UpdatePromptTemplateInputSchema.parse({ ...body, id });
        const updated = this.orchestrator.updatePromptTemplate(parsed);
        writeJson(res, updated ? 200 : 404, { prompt: updated });
        return;
      }

      if (promptPatchMatch && method === "DELETE") {
        const id = decodeRouteParam(promptPatchMatch[1], "promptId");
        const deleted = this.orchestrator.deletePromptTemplate(id);
        writeJson(res, deleted ? 200 : 404, { deleted });
        return;
      }

      const wfPatchMatch = pathname.match(/^\/api\/workflows\/([^/]+)$/);
      if (wfPatchMatch && method === "PATCH") {
        const id = decodeRouteParam(wfPatchMatch[1], "workflowId");
        const body = JsonRecordSchema.parse(await readJsonBody(req));
        const parsed = UpdateWorkflowInputSchema.parse({ ...body, id });
        if (!this.requireAdminPinHttp(req, res, `Update workflow "${id}"`)) {
          return;
        }
        const workflow = this.orchestrator.updateWorkflow(parsed);
        writeJson(res, workflow ? 200 : 404, { workflow });
        return;
      }

      if (wfPatchMatch && method === "DELETE") {
        const id = decodeRouteParam(wfPatchMatch[1], "workflowId");
        if (!this.requireAdminPinHttp(req, res, `Delete workflow "${id}"`)) {
          return;
        }
        const deleted = this.orchestrator.deleteWorkflow(id);
        writeJson(res, deleted ? 200 : 404, { deleted });
        return;
      }

      if (pathname === "/api/messages/search" && method === "GET") {
        const q = (url.searchParams.get("q") ?? "").trim();
        const threadId = url.searchParams.get("threadId")?.trim() || undefined;
        const agentIdParam = url.searchParams.get("agentId")?.trim() || undefined;
        const limitRaw = Number(url.searchParams.get("limit") ?? 20);
        const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(100, Math.floor(limitRaw)) : 20;
        if (!q) {
          writeJson(res, 200, { hits: [] });
          return;
        }
        if (agentIdParam) {
          const hits = this.orchestrator.db.searchMessagesFts(agentIdParam, q, { threadId, limit });
          writeJson(res, 200, { hits });
          return;
        }
        const hits = this.orchestrator
          .listAgents()
          .flatMap((agent) =>
            this.orchestrator.db
              .searchMessagesFts(agent.id, q, { threadId, limit })
              .map((hit) => ({ ...hit, agentId: agent.id })),
          )
          .sort((a, b) => b.score - a.score || b.createdAt.localeCompare(a.createdAt))
          .slice(0, limit);
        writeJson(res, 200, { hits });
        return;
      }

      const threadWindowMatch = pathname.match(/^\/api\/threads\/([^/]+)\/messages\/window$/);
      if (threadWindowMatch && method === "GET") {
        const threadId = decodeRouteParam(threadWindowMatch[1], "threadId");
        const aroundMessageId = url.searchParams.get("aroundMessageId")?.trim() || undefined;
        const beforeRaw = url.searchParams.get("before");
        const afterRaw = url.searchParams.get("after");
        const limitRaw = url.searchParams.get("limit");
        const messages = this.orchestrator.db.readMessageWindow(threadId, {
          aroundMessageId,
          before: beforeRaw !== null ? Number(beforeRaw) : undefined,
          after: afterRaw !== null ? Number(afterRaw) : undefined,
          limit: limitRaw !== null ? Number(limitRaw) : undefined,
        });
        writeJson(res, 200, { messages });
        return;
      }

      const memSearchMatch = pathname.match(/^\/api\/agents\/([^/]+)\/memories\/search$/);
      if (memSearchMatch && method === "GET") {
        const agentId = decodeRouteParam(memSearchMatch[1], "agentId");
        const q = (url.searchParams.get("q") ?? "").trim();
        const limitRaw = Number(url.searchParams.get("limit") ?? 20);
        const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(100, Math.floor(limitRaw)) : 20;
        const memories = this.orchestrator.db.searchMemoriesFts(agentId, q, { limit });
        writeJson(res, 200, { memories });
        return;
      }

      if (pathname === "/api/routines/calendar.ics" && method === "GET") {
        const agentId = url.searchParams.get("agentId") ?? undefined;
        const ics = this.orchestrator.exportRoutinesIcsCalendar(agentId);
        res.writeHead(200, {
          "Content-Type": "text/calendar; charset=utf-8",
          "Content-Disposition": 'attachment; filename="sapbot-routines.ics"',
          "Cache-Control": "no-store",
        });
        res.end(ics);
        return;
      }

      if (pathname === "/api/routine-flows" && method === "GET") {
        const routineId = url.searchParams.get("routineId") ?? undefined;
        writeJson(res, 200, { links: this.orchestrator.listRoutineFlowLinks(routineId) });
        return;
      }

      if (pathname === "/api/routine-flows" && method === "POST") {
        const parsed = CreateRoutineFlowLinkInputSchema.parse(await readJsonBody(req));
        if (!this.requireAdminPinHttp(req, res, "Create routine flow link")) {
          return;
        }
        const link = this.orchestrator.createRoutineFlowLink(parsed);
        writeJson(res, 201, { link });
        return;
      }

      const rfDelMatch = pathname.match(/^\/api\/routine-flows\/([^/]+)$/);
      if (rfDelMatch && method === "DELETE") {
        const id = decodeRouteParam(rfDelMatch[1], "routineFlowId");
        if (!this.requireAdminPinHttp(req, res, `Delete routine flow link "${id}"`)) {
          return;
        }
        writeJson(res, 200, { deleted: this.orchestrator.deleteRoutineFlowLink(id) });
        return;
      }

      if (pathname === "/api/waits" && method === "GET") {
        const agentId = url.searchParams.get("agentId") ?? undefined;
        writeJson(res, 200, { waits: this.orchestrator.listAgentWaits(agentId) });
        return;
      }

      if (pathname === "/api/waits" && method === "POST") {
        const parsed = CreateAgentWaitInputSchema.parse(await readJsonBody(req));
        const wait = this.orchestrator.createAgentWait(parsed);
        writeJson(res, 201, { wait });
        return;
      }

      const waitDelMatch = pathname.match(/^\/api\/waits\/([^/]+)$/);
      if (waitDelMatch && method === "DELETE") {
        const id = decodeRouteParam(waitDelMatch[1], "waitId");
        const queryStatus = url.searchParams.get("status");
        const body = WaitCloseBodySchema.parse(await readJsonBody(req));
        const status =
          queryStatus !== null && queryStatus !== ""
            ? WaitCloseStatusSchema.parse(queryStatus)
            : (body.status ?? "cancelled");
        const wait = this.orchestrator.closeAgentWait(id, status);
        writeJson(res, wait ? 200 : 404, { wait });
        return;
      }

      if (pathname === "/api/webhooks" && method === "GET") {
        writeJson(res, 200, { webhooks: this.orchestrator.listWebhooks() });
        return;
      }

      if (pathname === "/api/webhooks" && method === "POST") {
        const parsed = CreateWebhookInputSchema.parse(await readJsonBody(req));
        if (!this.requireAdminPinHttp(req, res, `Create webhook "${parsed.name}"`)) {
          return;
        }
        const webhook = this.orchestrator.createWebhook(parsed);
        writeJson(res, 201, { webhook });
        return;
      }

      const webhookDelMatch = pathname.match(/^\/api\/webhooks\/([^/]+)$/);
      if (webhookDelMatch && method === "DELETE") {
        const id = decodeRouteParam(webhookDelMatch[1], "webhookId");
        if (!this.requireAdminPinHttp(req, res, `Delete webhook "${id}"`)) {
          return;
        }
        const deleted = this.orchestrator.deleteWebhook(id);
        writeJson(res, deleted ? 200 : 404, { deleted });
        return;
      }

      if (pathname === "/api/bridges" && method === "GET") {
        writeJson(res, 200, { bridges: this.orchestrator.listMessagingBridges() });
        return;
      }

      if (pathname === "/api/bridges" && method === "POST") {
        const parsed = CreateMessagingBridgeInputSchema.parse(await readJsonBody(req));
        if (!this.requireAdminPinHttp(req, res, `Create messaging bridge "${parsed.name}"`)) {
          return;
        }
        const bridge = this.orchestrator.createMessagingBridge(parsed);
        writeJson(res, 201, { bridge });
        return;
      }

      const bridgeToggleMatch = pathname.match(/^\/api\/bridges\/([^/]+)\/toggle$/);
      if (bridgeToggleMatch && method === "PATCH") {
        const id = decodeRouteParam(bridgeToggleMatch[1], "bridgeId");
        const body = ToggleEnabledBodySchema.parse(await readJsonBody(req));
        if (!this.requireAdminPinHttp(req, res, `Toggle messaging bridge "${id}"`)) {
          return;
        }
        const bridge = this.orchestrator.toggleMessagingBridge(id, body.enabled);
        writeJson(res, bridge ? 200 : 404, { bridge });
        return;
      }

      const bridgeTestMatch = pathname.match(/^\/api\/bridges\/([^/]+)\/test$/);
      if (bridgeTestMatch && method === "POST") {
        const id = decodeRouteParam(bridgeTestMatch[1], "bridgeId");
        const body = TestBridgeBodySchema.parse(await readJsonBody(req));
        const result = await this.orchestrator.testMessagingBridge(id, body.text);
        writeJson(res, result.ok ? 200 : 400, result);
        return;
      }

      const bridgeDelMatch = pathname.match(/^\/api\/bridges\/([^/]+)$/);
      if (bridgeDelMatch && method === "DELETE") {
        const id = decodeRouteParam(bridgeDelMatch[1], "bridgeId");
        if (!this.requireAdminPinHttp(req, res, `Delete messaging bridge "${id}"`)) {
          return;
        }
        const deleted = this.orchestrator.deleteMessagingBridge(id);
        writeJson(res, deleted ? 200 : 404, { deleted });
        return;
      }

      const waConnectMatch = pathname.match(/^\/api\/bridges\/([^/]+)\/whatsapp\/connect$/);
      if (waConnectMatch && method === "POST") {
        const id = decodeRouteParam(waConnectMatch[1], "bridgeId");
        const result = await this.orchestrator.connectWhatsAppBridge(id);
        writeJson(res, 200, result);
        return;
      }

      const waDisconnectMatch = pathname.match(/^\/api\/bridges\/([^/]+)\/whatsapp\/disconnect$/);
      if (waDisconnectMatch && method === "POST") {
        const id = decodeRouteParam(waDisconnectMatch[1], "bridgeId");
        await this.orchestrator.disconnectWhatsAppBridge(id);
        writeJson(res, 200, { ok: true });
        return;
      }

      if (pathname === "/api/connectors/status" && method === "GET") {
        const [github, onePassword, bitwarden, protonPass] = await Promise.all([
          this.orchestrator.getGitHubConnectorStatus(),
          this.orchestrator.getOnePasswordStatus(),
          this.orchestrator.getBitwardenStatus(),
          this.orchestrator.getProtonPassStatus(),
        ]);
        const composio = this.orchestrator.getComposioStatus();
        writeJson(res, 200, { github, onePassword, bitwarden, protonPass, composio });
        return;
      }

      if (pathname === "/api/sites" && method === "GET") {
        writeJson(res, 200, { sites: this.orchestrator.listHostedSites() });
        return;
      }

      if (pathname === "/api/sites" && method === "POST") {
        const pinCheck = this.verifyAdminPinForRequest(req, "Publish hosted site");
        if (!pinCheck.ok) {
          if (pinCheck.retryAfterSeconds) {
            res.setHeader("Retry-After", String(pinCheck.retryAfterSeconds));
          }
          writeJson(res, pinCheck.status, {
            error: pinCheck.error,
            retryAfterSeconds: pinCheck.retryAfterSeconds,
          });
          return;
        }
        const parsed = CreateHostedSiteInputSchema.parse(await readJsonBody(req));
        const agentWorkspaces = this.orchestrator.listAgents().map((item) => item.workspacePath);
        if (
          !isSafeHostedSitePath(
            parsed.directoryPath,
            this.orchestrator.workspaceManager.baseRoot,
            this.orchestrator.workspaceManager.sharedRoot,
            agentWorkspaces,
          )
        ) {
          writeJson(res, 403, {
            error:
              "Hosted site directory must be inside a SapBot workspace and cannot expose sensitive host folders.",
          });
          return;
        }
        const site = await this.orchestrator.createHostedSite(parsed);
        writeJson(res, 201, { site });
        return;
      }

      const siteStartMatch = pathname.match(/^\/api\/sites\/([^/]+)\/start$/);
      if (siteStartMatch && method === "POST") {
        const id = decodeRouteParam(siteStartMatch[1], "siteId");
        if (!this.requireAdminPinHttp(req, res, `Start hosted site "${id}"`)) {
          return;
        }
        const site = await this.orchestrator.startHostedSite(id);
        writeJson(res, site ? 200 : 404, { site });
        return;
      }

      const siteStopMatch = pathname.match(/^\/api\/sites\/([^/]+)\/stop$/);
      if (siteStopMatch && method === "POST") {
        const id = decodeRouteParam(siteStopMatch[1], "siteId");
        if (!this.requireAdminPinHttp(req, res, `Stop hosted site "${id}"`)) {
          return;
        }
        const site = await this.orchestrator.stopHostedSite(id);
        writeJson(res, site ? 200 : 404, { site });
        return;
      }

      const siteTicketMatch = pathname.match(/^\/api\/sites\/([^/]+)\/preview-ticket$/);
      if (siteTicketMatch && method === "POST") {
        const id = decodeRouteParam(siteTicketMatch[1], "siteId");
        const site = this.orchestrator.listHostedSites().find((item) => item.id === id);
        if (!site) {
          writeJson(res, 404, { error: "Hosted site not found." });
          return;
        }
        const now = Date.now();
        this.pruneRateMap(this.sitePreviewTickets, (entry) => entry.expiresAt <= now);
        const ticket = randomBytes(24).toString("hex");
        this.sitePreviewTickets.set(ticket, { siteId: id, expiresAt: now + 60_000 });
        writeJson(res, 200, {
          ticket,
          previewPath: `/api/sites/${encodeURIComponent(id)}/proxy/?ticket=${ticket}`,
        });
        return;
      }

      const siteDelMatch = pathname.match(/^\/api\/sites\/([^/]+)$/);
      if (siteDelMatch && method === "DELETE") {
        const id = decodeRouteParam(siteDelMatch[1], "siteId");
        if (!this.requireAdminPinHttp(req, res, `Delete hosted site "${id}"`)) {
          return;
        }
        const deleted = await this.orchestrator.deleteHostedSite(id);
        writeJson(res, deleted ? 200 : 404, { deleted });
        return;
      }

      if (pathname === "/api/vault" && method === "GET") {
        writeJson(res, 200, { items: this.orchestrator.listVaultItems() });
        return;
      }

      if (pathname === "/api/vault" && method === "POST") {
        const parsed = CreateVaultItemInputSchema.parse(await readJsonBody(req));
        if (!this.requireAdminPinHttp(req, res, `Create vault item "${parsed.label}"`)) {
          return;
        }
        const item = this.orchestrator.createVaultItem(parsed);
        writeJson(res, 201, { item });
        return;
      }

      const vaultDelMatch = pathname.match(/^\/api\/vault\/([^/]+)$/);
      if (vaultDelMatch && method === "DELETE") {
        const id = decodeRouteParam(vaultDelMatch[1], "vaultId");
        if (!this.requireAdminPinHttp(req, res, `Delete vault item "${id}"`)) {
          return;
        }
        const deleted = this.orchestrator.deleteVaultItem(id);
        writeJson(res, deleted ? 200 : 404, { deleted });
        return;
      }

      const vaultTotpMatch = pathname.match(/^\/api\/vault\/([^/]+)\/totp$/);
      if (vaultTotpMatch && method === "GET") {
        const vaultId = decodeRouteParam(vaultTotpMatch[1], "vaultId");
        if (!this.requireAdminPinHttp(req, res, `Read TOTP code for vault item "${vaultId}"`)) {
          return;
        }
        const totp = this.orchestrator.generateVaultTotp(vaultId);
        if (!totp) {
          writeJson(res, 404, { error: "TOTP not configured for vault item" });
          return;
        }
        writeJson(res, 200, totp);
        return;
      }

      if (pathname === "/api/routines" && method === "GET") {
        writeJson(res, 200, { routines: this.orchestrator.listAllRoutines() });
        return;
      }

      if (pathname === "/api/routines" && method === "POST") {
        const parsed = CreateRoutineInputSchema.parse(await readJsonBody(req));
        if (!this.requireAdminPinHttp(req, res, `Create routine "${parsed.name}"`)) {
          return;
        }
        const routine = this.orchestrator.createRoutine(parsed);
        writeJson(res, 201, { routine });
        return;
      }

      const routineItemMatch = pathname.match(/^\/api\/routines\/([^/]+)$/);
      if (routineItemMatch) {
        const routineId = decodeRouteParam(routineItemMatch[1], "routineId");
        if (method === "PATCH") {
          const rawBody = JsonRecordSchema.parse(await readJsonBody(req));
          const parsed = UpdateRoutineBodySchema.parse(rawBody);
          const isToggleOnly =
            parsed.enabled !== undefined &&
            parsed.agentId === undefined &&
            parsed.name === undefined &&
            parsed.prompt === undefined &&
            parsed.intervalMinutes === undefined &&
            parsed.cronExpression === undefined;
          if (
            !this.requireAdminPinHttp(
              req,
              res,
              isToggleOnly ? `Toggle routine "${routineId}"` : `Update routine "${routineId}"`,
            )
          ) {
            return;
          }
          if (isToggleOnly) {
            const routine = this.orchestrator.toggleRoutine(routineId, parsed.enabled as boolean);
            writeJson(res, routine ? 200 : 404, { routine });
            return;
          }
          if (!this.orchestrator.db.getRoutine(routineId)) {
            writeJson(res, 404, { error: "Routine not found", routine: null });
            return;
          }
          const routine = this.orchestrator.updateRoutine({ ...parsed, id: routineId });
          writeJson(res, 200, { routine });
          return;
        }
        if (method === "DELETE") {
          if (!this.requireAdminPinHttp(req, res, `Delete routine "${routineId}"`)) {
            return;
          }
          const deleted = this.orchestrator.deleteRoutine(routineId);
          writeJson(res, deleted ? 200 : 404, { deleted });
          return;
        }
      }

      const routineRunMatch = pathname.match(/^\/api\/routines\/([^/]+)\/run$/);
      if (routineRunMatch && method === "POST") {
        const routineId = decodeRouteParam(routineRunMatch[1], "routineId");
        if (!this.requireAdminPinHttp(req, res, `Run routine "${routineId}"`)) {
          return;
        }
        const routine = await this.orchestrator.runRoutineNow(routineId);
        writeJson(res, routine ? 200 : 404, { routine });
        return;
      }

      if (pathname === "/api/remote-desktop/status" && method === "GET") {
        if (!this.requireAdminPinHttp(req, res, "Inspect Remote Desktop status")) {
          return;
        }
        const rawTarget = url.searchParams.get("target") ?? undefined;
        const target = rawTarget ? RemoteDesktopTargetSchema.parse(rawTarget) : undefined;
        const status = await this.orchestrator.getRemoteDesktopStatus(target);
        writeJson(res, 200, status);
        return;
      }

      if (pathname === "/api/remote-desktop/sessions" && method === "POST") {
        if (!this.requireAdminPinHttp(req, res, "Create Remote Desktop session")) {
          return;
        }
        if (this.orchestrator.remoteDesktop.listSessions().length >= MAX_RD_SESSIONS) {
          writeJson(res, 429, { error: "Maximum concurrent Remote Desktop sessions reached." });
          return;
        }
        const body = CreateRemoteDesktopSessionBodySchema.parse(await readJsonBody(req));
        const session = await this.orchestrator.createRemoteDesktopSession(body);
        writeJson(res, 201, { session });
        return;
      }

      const rdDisplayMatch = pathname.match(/^\/api\/remote-desktop\/sessions\/([^/]+)\/display$/);
      if (rdDisplayMatch && method === "POST") {
        const id = decodeRouteParam(rdDisplayMatch[1], "sessionId");
        if (!this.requireAdminPinHttp(req, res, `Select Remote Desktop display on session "${id}"`)) {
          return;
        }
        const body = SelectRemoteDesktopDisplayBodySchema.parse(await readJsonBody(req));
        const session = await this.orchestrator.selectRemoteDesktopDisplay(id, body.displayId, body.target);
        writeJson(res, session ? 200 : 404, { session });
        return;
      }

      const rdSessionDelMatch = pathname.match(/^\/api\/remote-desktop\/sessions\/([^/]+)$/);
      if (rdSessionDelMatch && method === "DELETE") {
        const id = decodeRouteParam(rdSessionDelMatch[1], "sessionId");
        if (!this.requireAdminPinHttp(req, res, `Close Remote Desktop session "${id}"`)) {
          return;
        }
        const orphanTimer = this.rdOrphanCleanupTimers.get(id);
        if (orphanTimer) {
          clearTimeout(orphanTimer);
          this.rdOrphanCleanupTimers.delete(id);
        }
        const session = this.orchestrator.closeRemoteDesktopSession(id);
        writeJson(res, session ? 200 : 404, { session });
        return;
      }

      if (pathname === "/api/remote-desktop/frame" && method === "GET") {
        if (!this.requireAdminPinHttp(req, res, "Capture Remote Desktop frame")) {
          return;
        }
        const sessionId = url.searchParams.get("sessionId") ?? undefined;
        const displayId = url.searchParams.get("displayId") ?? undefined;
        const rawTarget = url.searchParams.get("target") ?? undefined;
        const target = rawTarget ? RemoteDesktopTargetSchema.parse(rawTarget) : undefined;
        const rawWidth = Number(url.searchParams.get("maxWidth") ?? 1280);
        const maxWidth = Number.isFinite(rawWidth) && rawWidth > 0 ? rawWidth : 1280;
        const format = url.searchParams.get("format") ?? "jpeg";
        const frame = await this.orchestrator.captureRemoteDesktopFrame({
          displayId,
          maxWidth,
          sessionId,
          target,
        });

        if (format === "json") {
          writeJson(res, 200, { frame });
          return;
        }

        const buf = Buffer.from(frame.imageBase64, "base64");
        res.writeHead(200, {
          "Content-Type": "image/jpeg",
          "Content-Length": String(buf.byteLength),
          "Cache-Control": "no-store",
          "X-Display-Id": frame.displayId,
          "X-Screen-Width": String(frame.width),
          "X-Screen-Height": String(frame.height),
        });
        res.end(buf);
        return;
      }

      if (pathname === "/api/remote-desktop/input" && method === "POST") {
        if (!this.requireAdminPinHttp(req, res, "Dispatch Remote Desktop input")) {
          return;
        }
        const parsed = RemoteDesktopInputSchema.parse(await readJsonBody(req));
        const result = await this.orchestrator.dispatchRemoteDesktopInput(parsed);
        writeJson(res, 200, { result });
        return;
      }

      // ---- Phase 3 Desktop Parity & Full Portable Backup Endpoints ----

      if (pathname === "/api/backup/full" && method === "GET") {
        if (!this.requireAdminPinHttp(req, res, "Download full portable backup")) {
          return;
        }
        const zipBuf = this.orchestrator.exportFullPortableBackupZip(this.mode);
        const stamp = new Date().toISOString().slice(0, 10);
        res.writeHead(200, {
          "Content-Type": "application/zip",
          "Content-Length": String(zipBuf.byteLength),
          "Content-Disposition": `attachment; filename="sapbot-full-backup-${stamp}.zip"`,
          "Cache-Control": "no-store",
        });
        res.end(zipBuf);
        return;
      }

      if (pathname === "/api/bundle/export" && method === "GET") {
        if (!this.requireAdminPinHttp(req, res, "Export instance bundle")) {
          return;
        }
        const format = url.searchParams.get("format") === "json" ? "json" : "zip";
        if (format === "json") {
          const bundle = this.orchestrator.exportInstanceBundle(this.version);
          writeJson(res, 200, { bundle });
          return;
        }
        const zipBuf = this.orchestrator.exportInstanceZip(this.version);
        res.writeHead(200, {
          "Content-Type": "application/zip",
          "Content-Length": String(zipBuf.byteLength),
          "Content-Disposition": `attachment; filename="sapbot-bundle-${new Date().toISOString().slice(0, 10)}.zip"`,
          "Cache-Control": "no-store",
        });
        res.end(zipBuf);
        return;
      }

      if (pathname === "/api/bundle/import" && method === "POST") {
        if (!this.requireAdminPinHttp(req, res, "Import instance bundle")) {
          return;
        }
        const rawBuf = await readBinaryBody(req, 64 * 1024 * 1024);
        const isZip = rawBuf.length >= 2 && rawBuf[0] === 0x50 && rawBuf[1] === 0x4b;
        const result = isZip
          ? this.orchestrator.importInstanceZip(rawBuf)
          : this.orchestrator.importInstanceBundle(JSON.parse(rawBuf.toString("utf8")));
        writeJson(res, 200, { result });
        return;
      }

      if (pathname === "/api/updates/check" && method === "GET") {
        const update = await this.orchestrator.checkForUpdates(this.version);
        writeJson(res, 200, { update });
        return;
      }

      if (pathname === "/api/themes" && method === "GET") {
        writeJson(res, 200, {
          themes: this.orchestrator.listThemes(),
          activeThemeId: this.orchestrator.getActiveThemeId(),
        });
        return;
      }

      if (pathname === "/api/themes/active" && method === "PUT") {
        const body = z.object({ themeId: z.string().min(1) }).parse(await readJsonBody(req));
        const activeThemeId = this.orchestrator.setActiveThemeId(body.themeId);
        writeJson(res, 200, { activeThemeId });
        return;
      }

      if (pathname === "/api/providers/credentials") {
        if (method === "GET") {
          writeJson(res, 200, { credentials: this.orchestrator.listCredentials() });
          return;
        }
        if (method === "POST") {
          const parsed = ProviderCredentialInputSchema.parse(await readJsonBody(req));
          if (!this.requireAdminPinHttp(req, res, `Save credential for provider ${parsed.providerId}`)) {
            return;
          }
          const credential = this.orchestrator.saveCredential(parsed);
          writeJson(res, 200, { credential });
          return;
        }
      }

      if (pathname === "/api/providers/probe-local" && method === "GET") {
        const servers = await this.orchestrator.probeLocalServers();
        writeJson(res, 200, { servers });
        return;
      }

      if (pathname === "/api/providers/install-cli" && method === "POST") {
        const body = z.object({ providerId: AnyProviderIdSchema }).parse(await readJsonBody(req));
        if (!this.requireAdminPinHttp(req, res, `Install CLI for ${body.providerId}`)) {
          return;
        }
        const result = await this.orchestrator.installCli(body.providerId);
        writeJson(res, 200, result);
        return;
      }

      if (pathname === "/api/providers/remove-cli" && method === "POST") {
        const body = z.object({ providerId: AnyProviderIdSchema }).parse(await readJsonBody(req));
        if (!this.requireAdminPinHttp(req, res, `Remove CLI for ${body.providerId}`)) {
          return;
        }
        const result = await this.orchestrator.removeCli(body.providerId);
        writeJson(res, 200, result);
        return;
      }

      const importCliHistoryMatch = pathname.match(/^\/api\/agents\/([^/]+)\/import-cli-history$/);
      if (importCliHistoryMatch && method === "POST") {
        const agentId = decodeRouteParam(importCliHistoryMatch[1], "agentId");
        const result = await this.orchestrator.importCliHistory(agentId);
        writeJson(res, 200, { result });
        return;
      }

      const duplicateAgentMatch = pathname.match(/^\/api\/agents\/([^/]+)\/duplicate$/);
      if (duplicateAgentMatch && method === "POST") {
        const agentId = decodeRouteParam(duplicateAgentMatch[1], "agentId");
        const existing = this.orchestrator.listAgents().find((item) => item.id === agentId);
        if (existing) {
          const serverCfg = this.orchestrator.getServerSettings();
          const isPrivilegedProvider =
            existing.providerId === "custom-acp" ||
            existing.providerId.startsWith("custom:") ||
            existing.providerId.startsWith("acp:") ||
            serverCfg.customAcpAgents.some((item) => item.id === existing.providerId) ||
            serverCfg.customProviders.some((item) => item.id === existing.providerId);
          const isPrivileged =
            existing.permissionMode === "full-access" ||
            existing.computerUse ||
            Boolean(existing.customCommand?.trim()) ||
            existing.allowedFolders.some((folder) => folder.trim().length > 0) ||
            existing.excludedFolders.some((folder) => folder.trim().length > 0) ||
            isPrivilegedProvider ||
            !isWithinDir(existing.workspacePath, this.orchestrator.workspaceManager.baseRoot);
          if (
            isPrivileged &&
            !this.requireAdminPinHttp(req, res, `Duplicate privileged agent "${existing.name}"`)
          ) {
            return;
          }
        }
        const agent = this.orchestrator.duplicateAgent(agentId);
        writeJson(res, 201, { agent });
        return;
      }

      const skillsAgentMatch = pathname.match(/^\/api\/agents\/([^/]+)\/skills$/);
      if (skillsAgentMatch && method === "GET") {
        const agentId = decodeRouteParam(skillsAgentMatch[1], "agentId");
        writeJson(res, 200, { skills: this.orchestrator.listSkills(agentId) });
        return;
      }

      const filesPreviewMatch = pathname.match(/^\/api\/agents\/([^/]+)\/files\/preview$/);
      if (filesPreviewMatch && method === "GET") {
        const agentId = decodeRouteParam(filesPreviewMatch[1], "agentId");
        const relPath = url.searchParams.get("path") ?? "";
        const preview = this.orchestrator.readFilePreview(agentId, relPath);
        writeJson(res, 200, { preview });
        return;
      }

      const agentPinsMatch = pathname.match(/^\/api\/agents\/([^/]+)\/pins$/);
      if (agentPinsMatch && method === "GET") {
        const agentId = decodeRouteParam(agentPinsMatch[1], "agentId");
        writeJson(res, 200, { pins: this.orchestrator.listPinnedMessagesForAgent(agentId) });
        return;
      }

      if (pathname === "/api/workspace/transfer" && method === "POST") {
        const body = z
          .object({
            fromAgentId: z.string().min(1),
            toAgentId: z.string().min(1),
            relativePath: z.string().min(1),
          })
          .parse(await readJsonBody(req));
        if (!this.requireAdminPinHttp(req, res, "Transfer workspace file between agents")) {
          return;
        }
        const copiedPath = this.orchestrator.transferFileBetweenAgents(
          body.fromAgentId,
          body.toAgentId,
          body.relativePath,
        );
        writeJson(res, 200, { path: copiedPath });
        return;
      }

      if (pathname === "/api/skills/marketplace" && method === "POST") {
        if (!this.requireAdminPinHttp(req, res, "Install marketplace skill")) {
          return;
        }
        const parsed = InstallMarketplaceSkillInputSchema.parse(await readJsonBody(req));
        const skill = this.orchestrator.installMarketplaceSkill(parsed);
        writeJson(res, 201, { skill });
        return;
      }

      if (pathname === "/api/skills/from-url" && method === "POST") {
        if (!this.requireAdminPinHttp(req, res, "Install skill from URL")) {
          return;
        }
        const body = z
          .object({
            url: z.string().url(),
            agentId: z.string().min(1).optional(),
          })
          .parse(await readJsonBody(req));
        const skill = await this.orchestrator.installSkillFromUrl(body.url, body.agentId);
        writeJson(res, 201, { skill });
        return;
      }

      const threadClearMatch = pathname.match(/^\/api\/threads\/([^/]+)\/clear$/);
      if (threadClearMatch && method === "POST") {
        const threadId = decodeRouteParam(threadClearMatch[1], "threadId");
        const thread = this.orchestrator.clearThreadMessages(threadId);
        writeJson(res, 200, { thread });
        return;
      }

      const queueReorderMatch = pathname.match(/^\/api\/queue\/([^/]+)\/reorder$/);
      if (queueReorderMatch && method === "POST") {
        const itemId = decodeRouteParam(queueReorderMatch[1], "itemId");
        const body = z.object({ direction: z.enum(["up", "down"]) }).parse(await readJsonBody(req));
        const reordered = this.orchestrator.reorderQueueItem(itemId, body.direction);
        writeJson(res, reordered ? 200 : 404, { reordered });
        return;
      }

      const channelItemMatch = pathname.match(/^\/api\/channels\/([^/]+)$/);
      if (channelItemMatch) {
        const channelId = decodeRouteParam(channelItemMatch[1], "channelId");
        if (method === "PATCH") {
          if (!this.requireAdminPinHttp(req, res, `Update channel "${channelId}"`)) {
            return;
          }
          const body = JsonRecordSchema.parse(await readJsonBody(req));
          const parsed = UpdateChannelInputSchema.parse({ ...body, id: channelId });
          const channel = this.orchestrator.updateChannel(parsed);
          writeJson(res, 200, { channel });
          return;
        }
        if (method === "DELETE") {
          if (!this.requireAdminPinHttp(req, res, `Delete channel "${channelId}"`)) {
            return;
          }
          const deleted = this.orchestrator.deleteChannel(channelId);
          writeJson(res, deleted ? 200 : 404, { deleted });
          return;
        }
      }

      const channelClearMatch = pathname.match(/^\/api\/channels\/([^/]+)\/clear$/);
      if (channelClearMatch && method === "POST") {
        const channelId = decodeRouteParam(channelClearMatch[1], "channelId");
        if (!this.requireAdminPinHttp(req, res, `Clear channel "${channelId}"`)) {
          return;
        }
        const cleared = this.orchestrator.clearChannelMessages(channelId);
        writeJson(res, cleared ? 200 : 404, { cleared });
        return;
      }

      const channelCompactMatch = pathname.match(/^\/api\/channels\/([^/]+)\/compact$/);
      if (channelCompactMatch && method === "POST") {
        const channelId = decodeRouteParam(channelCompactMatch[1], "channelId");
        if (!this.requireAdminPinHttp(req, res, `Compact channel "${channelId}"`)) {
          return;
        }
        const channel = this.orchestrator.compactChannel(channelId);
        writeJson(res, 200, { channel });
        return;
      }

      const channelMsgReactMatch = pathname.match(/^\/api\/channel-messages\/([^/]+)\/react$/);
      if (channelMsgReactMatch && method === "POST") {
        const msgId = decodeRouteParam(channelMsgReactMatch[1], "messageId");
        const body = ReactMessageBodySchema.parse(await readJsonBody(req));
        const message = this.orchestrator.toggleChannelMessageReaction(
          msgId,
          body.emoji || "👍",
          body.actor || "user",
        );
        writeJson(res, message ? 200 : 404, { message });
        return;
      }

      if (pathname === "/api/mailbox") {
        if (method === "GET") {
          const agentId = url.searchParams.get("agentId")?.trim() || undefined;
          writeJson(res, 200, { items: this.orchestrator.listAgentMail(agentId) });
          return;
        }
        if (method === "POST") {
          const parsed = SendAgentMailInputSchema.parse(await readJsonBody(req));
          const item = await this.orchestrator.sendAgentMail(parsed);
          writeJson(res, 201, { item });
          return;
        }
      }

      if (pathname === "/api/shared-kv") {
        if (method === "GET") {
          const namespace = url.searchParams.get("namespace")?.trim() || undefined;
          writeJson(res, 200, { items: this.orchestrator.listSharedKv(namespace) });
          return;
        }
        if (method === "PUT") {
          const parsed = SetSharedKvInputSchema.parse(await readJsonBody(req));
          const item = this.orchestrator.setSharedKv(parsed);
          writeJson(res, 200, { item });
          return;
        }
        if (method === "DELETE") {
          const namespace = url.searchParams.get("namespace") ?? "";
          const key = url.searchParams.get("key") ?? "";
          if (!namespace || !key) {
            writeJson(res, 400, { error: "Missing namespace or key query parameter" });
            return;
          }
          writeJson(res, 200, { deleted: this.orchestrator.deleteSharedKv(namespace, key) });
          return;
        }
      }

      if (pathname === "/api/outbound/recent" && method === "GET") {
        const limitRaw = Number(url.searchParams.get("limit") ?? 30);
        const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(100, Math.floor(limitRaw)) : 30;
        writeJson(res, 200, { deliveries: this.orchestrator.listRecentOutboundDeliveries(limit) });
        return;
      }

      if (pathname === "/api/usage" && method === "DELETE") {
        this.orchestrator.clearUsageEvents();
        writeJson(res, 200, { cleared: true });
        return;
      }

      const agentDataTableDelMatch = pathname.match(/^\/api\/agent-data\/tables\/([^/]+)$/);
      if (agentDataTableDelMatch && method === "DELETE") {
        const tableName = decodeRouteParam(agentDataTableDelMatch[1], "tableName");
        if (!this.requireAdminPinHttp(req, res, `Delete agent data table "${tableName}"`)) {
          return;
        }
        const deleted = this.orchestrator.deleteAgentDataTable(tableName);
        writeJson(res, deleted ? 200 : 404, { deleted });
        return;
      }

      if (pathname === "/api/mcp/servers" && method === "POST") {
        const parsed = CreateMcpServerInputSchema.parse(await readJsonBody(req));
        if (!this.requireAdminPinHttp(req, res, `Create MCP server "${parsed.name}"`)) {
          return;
        }
        const server = await this.orchestrator.createMcpServer(parsed);
        writeJson(res, 201, { server });
        return;
      }

      const mcpToggleMatch = pathname.match(/^\/api\/mcp\/servers\/([^/]+)\/toggle$/);
      if (mcpToggleMatch && method === "PATCH") {
        const id = decodeRouteParam(mcpToggleMatch[1], "serverId");
        const body = ToggleEnabledBodySchema.parse(await readJsonBody(req));
        if (!this.requireAdminPinHttp(req, res, `Toggle MCP server "${id}"`)) {
          return;
        }
        const server = await this.orchestrator.toggleMcpServer(id, body.enabled);
        writeJson(res, server ? 200 : 404, { server });
        return;
      }

      const mcpProbeMatch = pathname.match(/^\/api\/mcp\/servers\/([^/]+)\/probe$/);
      if (mcpProbeMatch && method === "POST") {
        const id = decodeRouteParam(mcpProbeMatch[1], "serverId");
        const server = await this.orchestrator.probeMcpServer(id);
        writeJson(res, server ? 200 : 404, { server });
        return;
      }

      const mcpDeleteMatch = pathname.match(/^\/api\/mcp\/servers\/([^/]+)$/);
      if (mcpDeleteMatch && method === "DELETE") {
        const id = decodeRouteParam(mcpDeleteMatch[1], "serverId");
        if (!this.requireAdminPinHttp(req, res, `Delete MCP server "${id}"`)) {
          return;
        }
        const deleted = this.orchestrator.deleteMcpServer(id);
        writeJson(res, deleted ? 200 : 404, { deleted });
        return;
      }

      if (pathname === "/api/browser/proxies") {
        if (method === "GET") {
          writeJson(res, 200, { proxies: this.orchestrator.listBrowserProxies() });
          return;
        }
        if (method === "POST") {
          const parsed = CreateBrowserProxyInputSchema.parse(await readJsonBody(req));
          if (!this.requireAdminPinHttp(req, res, `Create browser proxy "${parsed.name}"`)) {
            return;
          }
          const proxy = this.orchestrator.createBrowserProxy(parsed);
          writeJson(res, 201, { proxy });
          return;
        }
      }

      const browserProxyToggleMatch = pathname.match(/^\/api\/browser\/proxies\/([^/]+)\/toggle$/);
      if (browserProxyToggleMatch && method === "PATCH") {
        const id = decodeRouteParam(browserProxyToggleMatch[1], "proxyId");
        const body = ToggleEnabledBodySchema.parse(await readJsonBody(req));
        if (!this.requireAdminPinHttp(req, res, `Toggle browser proxy "${id}"`)) {
          return;
        }
        const proxy = this.orchestrator.toggleBrowserProxy(id, body.enabled);
        writeJson(res, proxy ? 200 : 404, { proxy });
        return;
      }

      const browserProxyDeleteMatch = pathname.match(/^\/api\/browser\/proxies\/([^/]+)$/);
      if (browserProxyDeleteMatch && method === "DELETE") {
        const id = decodeRouteParam(browserProxyDeleteMatch[1], "proxyId");
        if (!this.requireAdminPinHttp(req, res, `Delete browser proxy "${id}"`)) {
          return;
        }
        const deleted = this.orchestrator.deleteBrowserProxy(id);
        writeJson(res, deleted ? 200 : 404, { deleted });
        return;
      }

      if (pathname === "/api/vault/combined-logins" && method === "GET") {
        if (!this.requireAdminPinHttp(req, res, "List combined vault logins")) {
          return;
        }
        const logins = await this.orchestrator.listCombinedVaultLogins();
        writeJson(res, 200, { logins });
        return;
      }

      const vaultPatchMatch = pathname.match(/^\/api\/vault\/([^/]+)$/);
      if (vaultPatchMatch && method === "PATCH") {
        const id = decodeRouteParam(vaultPatchMatch[1], "vaultId");
        const body = JsonRecordSchema.parse(await readJsonBody(req));
        const parsed = UpdateVaultItemInputSchema.parse({ ...body, id });
        if (!this.requireAdminPinHttp(req, res, `Update vault item "${id}"`)) {
          return;
        }
        const item = this.orchestrator.updateVaultItem(parsed);
        writeJson(res, item ? 200 : 404, { item });
        return;
      }

      if (pathname === "/api/computer-use/status") {
        if (method === "GET") {
          writeJson(res, 200, this.orchestrator.getComputerUseStatus());
          return;
        }
        if (method === "PATCH") {
          const body = ToggleEnabledBodySchema.parse(await readJsonBody(req));
          if (!this.requireAdminPinHttp(req, res, `Set Computer Use enabled=${body.enabled}`)) {
            return;
          }
          writeJson(res, 200, this.orchestrator.setComputerUseEnabled(body.enabled));
          return;
        }
      }

      if (pathname === "/api/computer-use/action" && method === "POST") {
        if (!this.requireAdminPinHttp(req, res, "Execute Computer Use action")) {
          return;
        }
        const parsed = ComputerUseActionInputSchema.parse(await readJsonBody(req));
        const result = await this.orchestrator.executeComputerUseAction(parsed);
        writeJson(res, 200, result);
        return;
      }

      if (pathname === "/api/mac/automation" && method === "POST") {
        if (!this.requireAdminPinHttp(req, res, "Request Mac automation permission")) {
          return;
        }
        const body = z.object({ targets: z.array(MacAutomationTargetSchema) }).parse(await readJsonBody(req));
        const results = await this.orchestrator.requestMacAutomation(body.targets);
        writeJson(res, 200, { results });
        return;
      }

      if (pathname === "/api/voice/stop" && method === "POST") {
        writeJson(res, 200, this.orchestrator.stopSpeaking());
        return;
      }

      if (pathname === "/api/connectors/github/connect" && method === "POST") {
        if (!this.requireAdminPinHttp(req, res, "Connect GitHub connector")) {
          return;
        }
        const body = z.object({ token: z.string().min(1) }).parse(await readJsonBody(req));
        writeJson(res, 200, await this.orchestrator.connectGitHubConnector(body.token));
        return;
      }

      if (pathname === "/api/connectors/github/disconnect" && method === "POST") {
        if (!this.requireAdminPinHttp(req, res, "Disconnect GitHub connector")) {
          return;
        }
        writeJson(res, 200, await this.orchestrator.disconnectGitHubConnector());
        return;
      }

      if (pathname === "/api/connectors/github/repos" && method === "GET") {
        writeJson(res, 200, { repos: await this.orchestrator.listGitHubRepos() });
        return;
      }

      if (pathname === "/api/connectors/github/issues" && method === "GET") {
        const repo = (url.searchParams.get("repo") ?? "").trim();
        if (!repo) {
          writeJson(res, 400, { error: "Missing repo query parameter" });
          return;
        }
        writeJson(res, 200, { issues: await this.orchestrator.listGitHubIssues(repo) });
        return;
      }

      if (pathname === "/api/connectors/onepassword/connect" && method === "POST") {
        if (!this.requireAdminPinHttp(req, res, "Connect 1Password connector")) {
          return;
        }
        const body = z.object({ token: z.string().min(1) }).parse(await readJsonBody(req));
        writeJson(res, 200, await this.orchestrator.connectOnePassword(body.token));
        return;
      }

      if (pathname === "/api/connectors/onepassword/disconnect" && method === "POST") {
        if (!this.requireAdminPinHttp(req, res, "Disconnect 1Password connector")) {
          return;
        }
        writeJson(res, 200, await this.orchestrator.disconnectOnePassword());
        return;
      }

      if (pathname === "/api/connectors/onepassword/logins" && method === "GET") {
        if (!this.requireAdminPinHttp(req, res, "List 1Password logins")) {
          return;
        }
        writeJson(res, 200, { logins: await this.orchestrator.listOnePasswordLogins() });
        return;
      }

      if (pathname === "/api/connectors/bitwarden/connect" && method === "POST") {
        if (!this.requireAdminPinHttp(req, res, "Connect Bitwarden connector")) {
          return;
        }
        const body = z
          .object({
            serverUrl: z.string().optional(),
            email: z.string().optional(),
            sessionKey: z.string().min(1),
          })
          .parse(await readJsonBody(req));
        writeJson(res, 200, await this.orchestrator.connectBitwarden(body));
        return;
      }

      if (pathname === "/api/connectors/bitwarden/disconnect" && method === "POST") {
        if (!this.requireAdminPinHttp(req, res, "Disconnect Bitwarden connector")) {
          return;
        }
        writeJson(res, 200, await this.orchestrator.disconnectBitwarden());
        return;
      }

      if (pathname === "/api/connectors/bitwarden/logins" && method === "GET") {
        if (!this.requireAdminPinHttp(req, res, "List Bitwarden logins")) {
          return;
        }
        writeJson(res, 200, { logins: await this.orchestrator.listBitwardenLogins() });
        return;
      }

      if (pathname === "/api/connectors/proton/logins" && method === "GET") {
        if (!this.requireAdminPinHttp(req, res, "List Proton Pass logins")) {
          return;
        }
        writeJson(res, 200, { logins: await this.orchestrator.listProtonPassLogins() });
        return;
      }

      if (pathname === "/api/connectors/apple/query" && method === "POST") {
        if (!this.requireAdminPinHttp(req, res, "Query Apple app connector")) {
          return;
        }
        const body = z
          .object({
            app: z.enum(["Mail", "Calendar", "Contacts", "Reminders", "Notes", "Safari"]),
            action: z.enum(["list", "search", "summary"]).optional(),
            query: z.string().optional(),
            limit: z.number().int().min(1).max(25).optional(),
          })
          .parse(await readJsonBody(req));
        writeJson(res, 200, await this.orchestrator.queryAppleApp(body));
        return;
      }

      if (pathname === "/api/connectors/composio/connect" && method === "POST") {
        if (!this.requireAdminPinHttp(req, res, "Connect Composio connector")) {
          return;
        }
        const body = z.object({ apiKey: z.string().min(1) }).parse(await readJsonBody(req));
        writeJson(res, 200, await this.orchestrator.connectComposio(body.apiKey));
        return;
      }

      if (pathname === "/api/connectors/composio/disconnect" && method === "POST") {
        if (!this.requireAdminPinHttp(req, res, "Disconnect Composio connector")) {
          return;
        }
        writeJson(res, 200, this.orchestrator.disconnectComposio());
        return;
      }

      if (pathname === "/api/connectors/composio/execute" && method === "POST") {
        if (!this.requireAdminPinHttp(req, res, "Execute Composio action")) {
          return;
        }
        const body = z
          .object({
            actionName: z.string().min(1),
            input: z.record(z.string(), z.unknown()).default({}),
          })
          .parse(await readJsonBody(req));
        writeJson(res, 200, await this.orchestrator.executeComposioAction(body.actionName, body.input));
        return;
      }

      if (pathname === "/api/mac-node/status" && method === "GET") {
        writeJson(res, 200, { status: this.orchestrator.getMacNodeStatus() });
        return;
      }

      if (pathname === "/api/mac-node/kill-switch" && method === "POST") {
        let reason = "Kill-switch triggered via remote API";
        try {
          const rawBody = await readJsonBody(req);
          if (
            rawBody &&
            typeof rawBody === "object" &&
            typeof (rawBody as { reason?: unknown }).reason === "string" &&
            (rawBody as { reason: string }).reason.trim()
          ) {
            reason = (rawBody as { reason: string }).reason.trim();
          }
        } catch {
          // Optional body
        }
        const actorLabel = authContext.deviceId ? `Device ${authContext.deviceId}` : "Owner";
        this.orchestrator.db.appendAuditLog({
          actor: actorLabel,
          category: "security",
          action: "Mac Node Kill-Switch Requested",
          detail: `Triggered over HTTP from ${this.getClientIp(req)}: ${reason}`,
        });
        const status = this.orchestrator.triggerMacNodeKillSwitch(reason);
        writeJson(res, 200, { status });
        return;
      }

      if (pathname === "/api/mac-node/audit" && method === "DELETE") {
        if (!this.requireAdminPinHttp(req, res, "Clear Mac Node audit log")) {
          return;
        }
        this.orchestrator.macNodeHub.clearAudit();
        writeJson(res, 200, { status: this.orchestrator.getMacNodeStatus() });
        return;
      }

      writeJson(res, 404, { error: "Not found" });
    } catch (err) {
      if (err instanceof ZodError) {
        const summary = err.issues
          .map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`)
          .join("; ");
        writeJson(res, 400, { error: `Validation error: ${summary}` });
        return;
      }
      const message = err instanceof Error ? err.message : "Bad request";
      const lower = message.toLowerCase();
      const statusCode =
        message === "Request body too large"
          ? 413
          : lower.includes("disabled") ||
              lower.includes("approval required") ||
              lower.includes("denied") ||
              lower.includes("not active")
            ? 403
            : 400;
      writeJson(res, statusCode, { error: message });
    }
  }

  #attachRemoteDesktopSocket(ws: WebSocket, reqUrl: URL): void {
    const sessionId = reqUrl.searchParams.get("sessionId") ?? undefined;
    const rawTarget = reqUrl.searchParams.get("target") ?? undefined;
    const targetParse = rawTarget ? RemoteDesktopTargetSchema.safeParse(rawTarget) : null;
    if (targetParse && !targetParse.success) {
      ws.send(JSON.stringify({ type: "error", error: "Invalid Remote Desktop target." }));
      ws.close(4000, "Invalid target");
      return;
    }
    const target = targetParse?.success ? targetParse.data : undefined;
    const sessionTarget = sessionId ? this.orchestrator.getRemoteDesktopSessionTarget(sessionId) : undefined;
    const effectiveTarget =
      target ?? sessionTarget ?? (this.orchestrator.macNodeHub.canRelayRemoteDesktop() ? "mac-node" : "host");
    if (effectiveTarget === "host" && !this.orchestrator.getServerSettings().remoteDesktopEnabled) {
      ws.send(JSON.stringify({ type: "error", error: "Remote Desktop is disabled in Server Settings." }));
      ws.close(4003, "Remote Desktop disabled");
      return;
    }

    let session: ReturnType<typeof this.orchestrator.remoteDesktop.requireAuthorizedSession>;
    try {
      session = this.orchestrator.remoteDesktop.requireAuthorizedSession(
        sessionId,
        this.orchestrator.getServerSettings().remoteControlRequireApproval,
      );
    } catch {
      ws.send(
        JSON.stringify({
          type: "error",
          error: "Active approved Remote Desktop session is required.",
        }),
      );
      ws.close(4003, "Approval required");
      return;
    }

    if (sessionId) {
      const pendingTimer = this.rdOrphanCleanupTimers.get(sessionId);
      if (pendingTimer) {
        clearTimeout(pendingTimer);
        this.rdOrphanCleanupTimers.delete(sessionId);
      }
      this.activeRdSocketsBySession.set(sessionId, (this.activeRdSocketsBySession.get(sessionId) ?? 0) + 1);
    }

    let displayId = reqUrl.searchParams.get("displayId") ?? session?.displayId;
    let fps = Math.min(15, Math.max(1, Number(reqUrl.searchParams.get("fps") ?? session?.fps ?? 4) || 4));
    let maxWidth = Math.min(
      3840,
      Math.max(320, Number(reqUrl.searchParams.get("maxWidth") ?? session?.maxWidth ?? 1024) || 1024),
    );

    let inflight = false;
    let timer: ReturnType<typeof setInterval> | null = null;
    let consecutiveFrameErrors = 0;
    let lastFrameError = "";
    let cleanedUp = false;

    const stopLoop = () => {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
      if (cleanedUp) return;
      cleanedUp = true;
      if (sessionId) {
        const remaining = (this.activeRdSocketsBySession.get(sessionId) ?? 1) - 1;
        if (remaining <= 0) {
          this.activeRdSocketsBySession.delete(sessionId);
          const orphanTimer = setTimeout(() => {
            this.rdOrphanCleanupTimers.delete(sessionId);
            if ((this.activeRdSocketsBySession.get(sessionId) ?? 0) === 0) {
              this.orchestrator.closeRemoteDesktopSession(sessionId);
            }
          }, RD_DISCONNECT_GRACE_MS);
          orphanTimer.unref();
          this.rdOrphanCleanupTimers.set(sessionId, orphanTimer);
        } else {
          this.activeRdSocketsBySession.set(sessionId, remaining);
        }
      }
    };

    const pushFrame = async () => {
      if (inflight || ws.readyState !== WebSocket.OPEN) return;
      if (ws.bufferedAmount > 1_048_576) return;
      inflight = true;
      try {
        const frame = await this.orchestrator.captureRemoteDesktopFrame({
          displayId,
          maxWidth,
          sessionId,
          target: effectiveTarget,
        });
        consecutiveFrameErrors = 0;
        lastFrameError = "";
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "frame", frame }));
        }
      } catch (err) {
        consecutiveFrameErrors += 1;
        const message = err instanceof Error ? err.message : "Remote Desktop frame error";
        lastFrameError = message;
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "error", error: message }));
        }
        if (consecutiveFrameErrors >= 5) {
          stopLoop();
          if (ws.readyState === WebSocket.OPEN) {
            const safeReason =
              lastFrameError && Buffer.byteLength(lastFrameError, "utf8") <= 115
                ? lastFrameError
                : lastFrameError
                  ? `${lastFrameError.slice(0, 95)}...`
                  : "Remote desktop stream failed";
            ws.close(4004, safeReason);
          }
        }
      } finally {
        inflight = false;
      }
    };

    const restartLoop = () => {
      if (timer) clearInterval(timer);
      timer = setInterval(
        () => {
          void pushFrame();
        },
        Math.max(66, Math.round(1000 / fps)),
      );
      timer.unref();
    };

    restartLoop();
    void pushFrame();

    ws.on("message", (raw) => {
      const text = raw.toString("utf8");
      if (text === "ping") {
        ws.send("pong");
        return;
      }
      void (async () => {
        try {
          const msg = JSON.parse(text) as Record<string, unknown>;
          if (msg.type === "setParams") {
            let nextDisplayId = displayId;
            if (typeof msg.displayId === "string" && msg.displayId.trim()) {
              const trimmedDisplay = msg.displayId.trim();
              if (!/^[a-zA-Z0-9_-]{1,64}$/.test(trimmedDisplay)) {
                throw new Error("Invalid displayId");
              }
              nextDisplayId = trimmedDisplay;
            }
            const nextFps =
              typeof msg.fps === "number" && Number.isFinite(msg.fps)
                ? Math.min(15, Math.max(1, Math.round(msg.fps)))
                : fps;
            const nextMaxWidth =
              typeof msg.maxWidth === "number" && Number.isFinite(msg.maxWidth)
                ? Math.min(3840, Math.max(320, Math.round(msg.maxWidth)))
                : maxWidth;
            if (sessionId) {
              this.orchestrator.remoteDesktop.updateSessionStreamParams(sessionId, {
                displayId: nextDisplayId,
                fps: nextFps,
                maxWidth: nextMaxWidth,
              });
            }
            displayId = nextDisplayId;
            fps = nextFps;
            maxWidth = nextMaxWidth;
            restartLoop();
            await pushFrame();
            return;
          }

          const input = RemoteDesktopInputSchema.parse({
            ...msg,
            sessionId,
            target: effectiveTarget,
          });
          const result = await this.orchestrator.dispatchRemoteDesktopInput(input);
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "ack", ok: result.ok, result }));
          }
        } catch (err) {
          if (ws.readyState === WebSocket.OPEN) {
            const message = err instanceof Error ? err.message : "Invalid control packet";
            ws.send(JSON.stringify({ type: "error", error: message }));
          }
        }
      })();
    });

    ws.on("error", stopLoop);
    ws.on("close", stopLoop);
  }
}
